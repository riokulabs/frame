// What a failed statement does to a transaction, and when its function runs again (RFC 16, rules 14, 16 to 19
// and 23 to 26).
import { setTimeout as wait } from "node:timers/promises";
import { DatabaseError, failedByName, type ServerCause } from "./errors.ts";
import type { Ask } from "./sharing.ts";

/** Does one piece of work of a session after those before it, unless one of them failed. */
export type Work = <A>(work: () => Promise<A>) => Promise<A>;

/** One that has begun, on a connection that nobody else uses. */
export interface Transaction {
  readonly query: Ask;
  readonly commit: () => Promise<void>;
  /** Does not throw: when the end is not certain, it closes the connection (rule 50). */
  readonly undo: () => Promise<void>;
}

/** `again`: all is undone, and another try may go through. With `withoutNames`, if none of its statements has a name. */
export type Ending<T> =
  { readonly value: T } | { readonly again: ServerCause | undefined; readonly withoutNames?: true };

/** Thrown by the work of a statement: `answer` is what the caller hears, and then the transaction can only end (rule 70). */
export class OnlyEnds extends Error {
  readonly answer: unknown;

  constructor(answer: unknown) {
    super("This transaction can only end.");
    this.answer = answer;
  }
}

class TryAgain extends Error {}

/** Thrown by the function of a transaction, it makes the function run again from its start (rule 18). */
export const tryAgain = (): Error => new TryAgain("This transaction has to begin again.");

// PostgreSQL has texts, MariaDB has numbers. 1412: a migration rewrote a table after the first statement of a `read`, which
// sees one moment, and MariaDB does not have the table of that moment any more.
const conflicts: ReadonlySet<string | number> = new Set(["40001", "40P01", "55P03", 1213, 1205, 1020, 1412]);

export const isConflict = (error: unknown): error is DatabaseError =>
  error instanceof DatabaseError && error.cause !== undefined && conflicts.has(error.cause.code);

/** Sends no statement after one that failed: each later one fails as the first did (rules 16 and 17). */
function firstFailure() {
  const first = {
    // Only an error of this transaction counts as a conflict, and not each one that its function throws.
    failed: undefined as { readonly error: unknown } | undefined,
    /** Nothing failed, but nothing more can be sent or saved. */
    onlyEnds: false,
    async sent<A>(this: void, work: () => Promise<A>): Promise<A> {
      if (first.failed === undefined) {
        try {
          return await work();
        } catch (error) {
          if (error instanceof OnlyEnds) {
            first.onlyEnds = true;
            first.failed = { error: new TypeError("Somebody else has this key, so this transaction can only end.") };
            return error.answer as A;
          }
          first.failed ??= { error };
        }
      }
      throw first.failed.error;
    },
  };
  return first;
}

/**
 * Runs `run` in one transaction. Its first failed statement decides, also when `run` caught the error. So does `signal`,
 * until the saving begins: nobody waits any longer for `run` then, only for the statement that the server has.
 */
export async function runOnce<T>(
  transaction: Transaction,
  run: (work: Work) => Promise<T>,
  signal?: AbortSignal,
): Promise<Ending<T>> {
  const first = firstFailure();
  const { sent } = first;
  let last: Promise<unknown> = Promise.resolve();
  let isOver = false;
  let isStopped = false;
  const stopped = Promise.withResolvers<never>();
  // A `run` that throws at once leaves nobody who listens, and the reason would end the process.
  stopped.promise.catch(() => {});
  const stop = () => {
    if (!isOver) {
      isStopped = true;
      first.failed = { error: signal?.reason };
      stopped.reject(signal?.reason);
    }
  };
  // The whole work and not only what the driver says: a value that is refused before it is sent is a failure too.
  const inTurn: Work = (work) => {
    // One after another (rule 23). Each looks at its turn, and not when it is called, whether one before it failed: after
    // a deadlock MariaDB would save at once what still comes (rule 17). Once all is over, there is only the error that
    // says so (rule 25). A function that was stopped may still go on, and hears why.
    const answer = isStopped ? Promise.reject(signal?.reason) : isOver ? work() : last.then(() => sent(work));
    // Without the second function, the error of one that nobody waits for would end the process.
    const done = answer.then(
      () => {},
      () => {},
    );
    if (!isStopped) {
      last = done;
    }
    return answer;
  };
  /**
   * Also for those that `run` did not wait for: one that fails must be known before anything is saved (rule 24). `end`
   * is called in the same step as the last look, so nothing can start between the two.
   */
  const finish = async (end: () => Promise<void>) => {
    // One that is done may start another.
    for (let seen: Promise<unknown> | undefined; seen !== last; ) {
      seen = last;
      await seen;
    }
    await end();
  };
  const ending = (end: () => Promise<void>) => () => {
    isOver = true;
    return end();
  };
  try {
    signal?.throwIfAborted();
    signal?.addEventListener("abort", stop);
    const value = await Promise.race([run(inTurn), stopped.promise]);
    // PostgreSQL would save nothing now, and MariaDB what came before.
    await finish(first.onlyEnds ? ending(transaction.undo) : () => sent(ending(transaction.commit)));
    return { value };
  } catch (error) {
    // MariaDB undoes only the statement after 1205, so this is needed after a conflict too.
    await finish(ending(transaction.undo));
    if (isStopped) {
      throw signal?.reason;
    }
    if (error instanceof TryAgain) {
      return { again: undefined };
    }
    if (failedByName(first.failed?.error)) {
      return { again: first.failed.error.cause, withoutNames: true };
    }
    if (isConflict(first.failed?.error)) {
      return { again: first.failed.error.cause };
    }
    throw error;
  } finally {
    signal?.removeEventListener("abort", stop);
  }
}

/**
 * Each try takes a connection of its own, so that nobody holds one during a pause. A try that failed because of a name is made again
 * at once and does not count: it says nothing about others who change the same records. From then on, `hasNames` is false.
 */
export async function repeat<T>(
  attemptWith: (hasNames: boolean) => Promise<Ending<T>>,
  signal?: AbortSignal,
  pause: (ms: number) => Promise<unknown> = wait,
) {
  let hasNames = true;
  const attempt = async () => {
    signal?.throwIfAborted();
    const ended = await attemptWith(hasNames);
    if (hasNames && "again" in ended && ended.withoutNames) {
      hasNames = false;
      signal?.throwIfAborted();
      return attemptWith(hasNames);
    }
    return ended;
  };
  let ending = await attempt();
  for (const longest of [50, 100, 200]) {
    if ("value" in ending) {
      break;
    }
    await pause(Math.random() * longest);
    ending = await attempt();
  }
  if ("value" in ending) {
    return ending.value;
  }
  throw new DatabaseError(
    "database.conflict",
    "Others changed the same records at the same time, 4 times in a row. Nothing was saved. Try again later.",
    ending.again,
  );
}
