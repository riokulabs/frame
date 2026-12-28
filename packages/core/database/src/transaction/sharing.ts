// One time for several statements (RFC 27 rule 42).
import type { Answer, Engine } from "../connect/connect.ts";
import { aboutStatement } from "../trace/trace.ts";
import { tooSlow } from "./errors.ts";

/**
 * Sends a statement that may take at most `ms`, and never longer than the call allows. Absent: as long as that. `isKept`: the same
 * text comes again and again.
 */
export type Ask = (text: string, values: readonly unknown[], ms?: number, isKept?: boolean) => Promise<Answer>;

/** How long each statement may take, if a call says nothing else. */
export const usualMs = 5000;

/** Its value goes into the text of a statement. Both servers take 0 for "no limit", and PostgreSQL has this highest one. */
export function checkedMs(statementMs: number, name = "statementMs"): number {
  if (!(Number.isInteger(statementMs) && statementMs > 0 && statementMs < 2 ** 31)) {
    throw new TypeError(`${name} has to be a whole number of milliseconds, from 1 to 2147483647.`);
  }
  return statementMs;
}

/** Each new limit costs a statement, so what is left is rounded up to one of these parts. */
const parts = 50;

/** Every statement that is sent with it gets what is left of `allMs`. Only the time of the statements counts. */
export function sharing(ask: Ask, allMs: number): Ask {
  let left = checkedMs(allMs, "The time of a question");
  const step = Math.max(1, Math.floor(allMs / parts));
  return async (text, values, ms = allMs, isKept = false) => {
    if (left <= 0) {
      throw tooSlow();
    }
    const began = performance.now();
    try {
      return await ask(text, values, Math.min(ms, allMs, Math.ceil(left / step) * step), isKept);
    } finally {
      left -= performance.now() - began;
    }
  };
}

/** For the statements that come next in the same transaction. MariaDB counts in seconds. */
const settings: Readonly<Record<Engine, (ms: number) => string>> = {
  postgres: (ms) => `SELECT pg_catalog.set_config('statement_timeout', '${ms}', true)`,
  mariadb: (ms) => `SET max_statement_time = ${ms / 1000}`,
};

/** Tells the server the limit of a statement whenever it is another one than before. A transaction begins with `usualMs`. */
export function limitsOf(
  engine: Engine,
  usualMs: number,
  send: (...sent: Required<Parameters<Ask>>) => Promise<Answer>,
) {
  let now = usualMs;
  const set = async (ms: number) => {
    if (ms !== now) {
      await aboutStatement(undefined, () => send(settings[engine](ms), [], usualMs, false));
      now = ms;
    }
  };
  return {
    ask: ((text, values, ms = usualMs, isKept = false) => {
      const own = Math.min(ms, usualMs);
      return own === now ? send(text, values, own, isKept) : set(own).then(() => send(text, values, own, isKept));
    }) satisfies Ask,
    /** Before saving, which has a time of its own. */
    restore: () => set(usualMs),
  };
}
