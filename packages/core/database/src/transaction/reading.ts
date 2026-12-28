// One transaction for all questions of a request that reads. So all of them see the database at one moment, and only the
// first one pays for the beginning.
import { AsyncLocalStorage, AsyncResource } from "node:async_hooks";
import { failedByName } from "./errors.ts";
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
  /**
   * Once the questions before it have their answers, the transaction ends. The next one sees what was saved meanwhile.
   * Fulfilled when the connection is free again. Whoever goes on earlier makes the pool open another one.
   */
  renew(): Promise<void>;
  /** The request has its answer. The question that runs comes to its end, and from then on each one rejects. */
  end(): Promise<void>;
}

interface Held {
  readonly workspaceId: string;
  readonly statementMs: number;
  /** Absent while it waits for a connection. */
  began?: number;
  /** Fulfilled when the transaction is over, however it ended. */
  readonly over: Promise<void>;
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
  const run = (session: Session) => {
    held.began = performance.now();
    // A call on the database inside a question is refused there as in any other transaction. It remembers what surrounds this code,
    // as `AsyncLocalStorage.snapshot()` does, which costs ten times as much.
    const inside = new AsyncResource("transaction");
    ready.resolve({ session, inside: (run) => inside.runInAsyncScope(run) });
    return over.promise;
  };
  const held: Held = {
    ...{ workspaceId, statementMs, ready: ready.promise, end: over.resolve },
    // Its questions have said already what failed, and there was nothing to save.
    over: read(workspaceId, run, options).catch(ready.reject),
  };
  return held;
}

/** When `signal` is aborted, no further statement starts. The one that runs comes to its end. */
export function readingOn({ read }: Pick<Calls, "read">, signal?: AbortSignal): Reading {
  let held: Held | undefined;
  let idle: NodeJS.Timeout | undefined;
  let last: Promise<unknown> = Promise.resolve();
  let ended: Promise<void> = Promise.resolve();
  let isOver = false;
  /** What runs inside a question. It outlives the question in whatever that left behind. */
  const questions = new AsyncLocalStorage<{ isOpen: boolean }>();
  const age = () => (held?.began === undefined ? 0 : performance.now() - held.began);
  const letGo = () => {
    clearTimeout(idle);
    if (held !== undefined) {
      held.end();
      ended = held.over;
      held = undefined;
    }
  };
  const refuseLate = () => {
    if (isOver) {
      throw new TypeError("This request has its answer already, so nothing can be asked for it any more.");
    }
  };
  /** Whether the transaction that is there is one for this question. */
  const goesOn = (workspaceId: string, statementMs: number) =>
    held?.workspaceId === workspaceId && held.statementMs === statementMs && age() < longestMs;
  const asQuestion = <T>(run: (session: Session) => Promise<T>, session: Session): Promise<T> => {
    const question = { isOpen: true };
    return questions.run(question, run, session).finally(() => {
      question.isOpen = false;
    });
  };
  const ask = async <T>(
    workspaceId: string,
    run: (session: Session) => Promise<T>,
    statementMs: number,
    hasNames: boolean,
  ) => {
    refuseLate();
    clearTimeout(idle);
    if (!goesOn(workspaceId, statementMs)) {
      letGo();
    }
    held ??= hold(read, workspaceId, { statementMs, withoutNames: !hasNames, ...(signal && { signal }) });
    try {
      const { session, inside } = await held.ready;
      const value = await inside(() => asQuestion(run, session));
      idle = setTimeout(letGo, Math.max(0, Math.min(idleMs, longestMs - age()))).unref();
      return { value };
    } catch (error) {
      letGo();
      if (failedByName(error)) {
        return { again: error.cause, withoutNames: true as const };
      }
      if (isConflict(error)) {
        return { again: error.cause };
      }
      throw error;
    }
  };
  return {
    async read(workspaceId, run, { statementMs = usualMs, alone } = {}) {
      refuseLate();
      if (questions.getStore()?.isOpen) {
        // It would wait for the question in which it stands.
        throw new TypeError("A question stands inside another one of the same request. Use the session of that one.");
      }
      const answer = last.then(() => {
        if (alone !== undefined && !goesOn(workspaceId, statementMs)) {
          refuseLate();
          letGo();
          return read(workspaceId, (session) => asQuestion(run, session), {
            statementMs,
            alone,
            ...(signal && { signal }),
          });
        }
        return repeat((hasNames) => ask(workspaceId, run, statementMs, hasNames), signal);
      });
      last = answer.catch(() => {});
      return answer;
    },
    async renew() {
      last = last.then(letGo);
      await last;
      await ended;
    },
    async end() {
      isOver = true;
      await last;
      letGo();
      await ended;
    },
  };
}
