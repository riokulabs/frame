// One transaction for all questions of a request that reads. So all of them see the database at one moment, and only the
// first one pays for the beginning.
import { AsyncLocalStorage } from "node:async_hooks";
import { isConflict, repeat } from "./repeat.ts";
import type { Session } from "./session.ts";
import { usualMs } from "./sharing.ts";
import type { CallOptions, Calls } from "./transaction.ts";

/** Whoever asks nothing for this long does something else meanwhile, and others need the connection. */
const idleMs = 20;
/** A right that ended counts again after this time, also in an answer that takes long. */
const longestMs = 1000;

export interface Reading {
  /** One question after another. One that fails ends the transaction, and the next one gets a new one. */
  read: Calls["read"];
  /** Once the questions before it have their answers, the transaction ends. The next one sees what was saved meanwhile. */
  renew(): Promise<void>;
  /** The request has its answer. The question that runs comes to its end, and from then on each one rejects. */
  end(): void;
}

interface Held {
  readonly workspaceId: string;
  readonly statementMs: number;
  /** Absent while it waits for a connection. */
  began?: number;
  readonly ready: Promise<{ readonly session: Session; readonly inside: <T>(run: () => T) => T }>;
  end(): void;
}

function hold(
  read: Calls["read"],
  workspaceId: string,
  options: Required<Pick<CallOptions, "statementMs">> & CallOptions,
): Held {
  const ready = Promise.withResolvers<Awaited<Held["ready"]>>();
  const over = Promise.withResolvers<void>();
  const { statementMs } = options;
  const held: Held = { workspaceId, statementMs, ready: ready.promise, end: over.resolve };
  const run = (session: Session) => {
    held.began = performance.now();
    // A call on the database inside a question is refused there as in any other transaction.
    ready.resolve({ session, inside: AsyncLocalStorage.snapshot() });
    return over.promise;
  };
  // Its questions have said already what failed, and there was nothing to save.
  read(workspaceId, run, options).catch(ready.reject);
  return held;
}

/** When `signal` is aborted, no further statement starts. The one that runs comes to its end. */
export function readingOn({ read }: Pick<Calls, "read">, signal?: AbortSignal): Reading {
  let held: Held | undefined;
  let idle: NodeJS.Timeout | undefined;
  let last: Promise<unknown> = Promise.resolve();
  let isOver = false;
  /** What runs inside a question. It outlives the question in whatever that left behind. */
  const questions = new AsyncLocalStorage<{ isOpen: boolean }>();
  const age = () => (held?.began === undefined ? 0 : performance.now() - held.began);
  const letGo = () => {
    clearTimeout(idle);
    held?.end();
    held = undefined;
  };
  const refuseLate = () => {
    if (isOver) {
      throw new TypeError("This request has its answer already, so nothing can be asked for it any more.");
    }
  };
  const ask = async <T>(workspaceId: string, run: (session: Session) => Promise<T>, statementMs: number) => {
    refuseLate();
    clearTimeout(idle);
    if (held?.workspaceId !== workspaceId || held.statementMs !== statementMs || age() >= longestMs) {
      letGo();
    }
    held ??= hold(read, workspaceId, { statementMs, ...(signal && { signal }) });
    try {
      const { session, inside } = await held.ready;
      const question = { isOpen: true };
      const value = await inside(() => questions.run(question, run, session)).finally(() => {
        question.isOpen = false;
      });
      idle = setTimeout(letGo, Math.max(0, Math.min(idleMs, longestMs - age()))).unref();
      return { value };
    } catch (error) {
      letGo();
      if (isConflict(error)) {
        return { again: error.cause };
      }
      throw error;
    }
  };
  return {
    async read(workspaceId, run, { statementMs = usualMs } = {}) {
      refuseLate();
      if (questions.getStore()?.isOpen) {
        // It would wait for the question in which it stands.
        throw new TypeError("A question stands inside another one of the same request. Use the session of that one.");
      }
      const answer = last.then(() => repeat(() => ask(workspaceId, run, statementMs), signal));
      last = answer.catch(() => {});
      return answer;
    },
    async renew() {
      last = last.then(letGo);
      await last;
    },
    end() {
      isOver = true;
      void last.then(letGo);
    },
  };
}
