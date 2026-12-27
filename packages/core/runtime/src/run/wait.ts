// Tries to open the database of an app until it is ready (RFC 20 rules 37 to 41).
import { setTimeout } from "node:timers/promises";
import type { Attempts, Opened } from "./open.ts";

type Problem = Extract<Opened, { ok: false }>["problem"];

const longestPause = 30_000; // Milliseconds.
/** After that, whoever looks at the terminal hears that nothing has changed. */
const sayAgain = 60_000;
/** With any other code, waiting cannot help. */
const passing: ReadonlySet<string> = new Set([
  "migration.not_applied",
  "database.unavailable",
  "database.busy",
  "database.too_slow",
  "database.conflict",
  "database.outcome_unknown",
]);

/** Gives the open database, the problem that no waiting solves, or nothing after a stop. `say` gets each reason when it is new,
 * and again after a minute, with the seconds since the first try. */
export async function waitUntilOpen(
  { attempt, giveUp }: Attempts,
  say: (problem: Problem, seconds: number) => void,
  stop: AbortSignal,
  // A stop also ends the pause. Otherwise its timer would keep the process alive.
  pause: (milliseconds: number) => Promise<unknown> = (milliseconds) =>
    setTimeout(milliseconds, undefined, { signal: stop }).catch(() => undefined),
  now: () => number = () => performance.now(),
): Promise<Opened | undefined> {
  const stopped = new Promise<undefined>((resolve) => {
    stop.addEventListener("abort", () => resolve(undefined));
  });
  const tryOnce = () =>
    attempt().catch(async (error: unknown) => {
      await giveUp();
      throw error;
    });
  const began = now();
  let said: { readonly reason: string; readonly at: number } | undefined;
  for (let milliseconds = 1_000; ; milliseconds = Math.min(2 * milliseconds, longestPause)) {
    const opened = stop.aborted ? undefined : await Promise.race([tryOnce(), stopped]);
    if (opened === undefined || stop.aborted) {
      await giveUp();
      return undefined;
    }
    if (opened.ok) {
      return opened;
    }
    const { problem } = opened;
    if (!passing.has(problem.code)) {
      await giveUp();
      return opened;
    }
    // The message has the code of the server, so another one of these is news too.
    const reason = `${problem.code} ${problem.message}`;
    const at = now();
    if (reason !== said?.reason || at - said.at >= sayAgain) {
      say(problem, Math.round((at - began) / 1000));
      said = { reason, at };
    }
    await Promise.race([pause(milliseconds), stopped]);
  }
}
