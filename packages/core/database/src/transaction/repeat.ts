// What a failed statement does to a transaction, and when its function runs again (RFC 16, rules 14 and 16 to 19).
import { setTimeout as wait } from "node:timers/promises";
import type { Line } from "../connect/connect.ts";
import { DatabaseError, type ServerCause } from "./errors.ts";

type Query = Line["query"];

/** Does one piece of work of a session after those before it, unless one of them failed. */
export type Work = <A>(work: () => Promise<A>) => Promise<A>;

/** One that has begun, on a connection that nobody else uses. */
export interface Transaction {
  readonly query: Query;
  readonly commit: () => Promise<void>;
  /** Does not throw: when the end is not certain, it closes the connection (rule 50). */
  readonly undo: () => Promise<void>;
}

/** `again`: all is undone, and another try may go through. */
export type Ending<T> = { readonly value: T } | { readonly again: ServerCause | undefined };

class TryAgain extends Error {}

/** Thrown by the function of a transaction, it makes the function run again from its start (rule 18). */
export const tryAgain = (): Error => new TryAgain("This transaction has to begin again.");

// PostgreSQL has texts, MariaDB has numbers.
const conflicts: ReadonlySet<string | number> = new Set(["40001", "40P01", "55P03", 1213, 1205, 1020]);

const isConflict = (error: unknown): error is DatabaseError =>
  error instanceof DatabaseError && error.cause !== undefined && conflicts.has(error.cause.code);

/** Runs `run` in one transaction. Its first failed statement decides, also when `run` caught the error. */
export async function runOnce<T>(transaction: Transaction, run: (work: Work) => Promise<T>): Promise<Ending<T>> {
  // Only an error of this transaction counts as a conflict, and not each one that `run` throws.
  let failed: { readonly error: unknown } | undefined;
  const sent = async <A>(work: () => Promise<A>): Promise<A> => {
    if (failed === undefined) {
      try {
        return await work();
      } catch (error) {
        failed ??= { error };
      }
    }
    throw failed.error;
  };
  let last: Promise<unknown> = Promise.resolve();
  let isOver = false;
  // The whole work and not only what the driver says: a value that is refused before it is sent is a failure too.
  const inTurn: Work = (work) => {
    // One after another (rule 23). Each looks at its turn, and not when it is called, whether one before it failed: after
    // a deadlock MariaDB would save at once what still comes (rule 17). Once all is over, there is only the error that
    // says so (rule 25).
    const answer = isOver ? work() : last.then(() => sent(work));
    // Without the second function, the error of one that nobody waits for would end the process.
    last = answer.then(
      () => {},
      () => {},
    );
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
    const value = await run(inTurn);
    await finish(() => sent(ending(transaction.commit)));
    return { value };
  } catch (error) {
    // MariaDB undoes only the statement after 1205, so this is needed after a conflict too.
    await finish(ending(transaction.undo));
    if (error instanceof TryAgain) {
      return { again: undefined };
    }
    if (isConflict(failed?.error)) {
      return { again: failed.error.cause };
    }
    throw error;
  }
}

/** Each try takes a connection of its own, so that nobody holds one during a pause. */
export async function repeat<T>(attempt: () => Promise<Ending<T>>, pause: (ms: number) => Promise<unknown> = wait) {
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
