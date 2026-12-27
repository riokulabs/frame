// A command that writes into the database while the app runs. As long as it does, it stands among the processes that use the database, so
// that `contract` takes nothing away under it.
import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { type Database, poolOf } from "../connect/connect.ts";
import type { History, MigrationProblem } from "../plan/plan.ts";
import { countedOn } from "../transaction/transaction.ts";
import { announce, withdraw } from "./fits.ts";
import { askForm } from "./form.ts";
import { readAsApp } from "./journal.ts";
import { startSigns } from "./signs.ts";

/**
 * For what a server writes over another connection than those of `database`, such as its first workspace. Without it, the server would
 * say that all it began has ended, and `contract` would not wait.
 */
export const whileCounted = <T>(database: Database, work: () => Promise<T>): Promise<T> =>
  countedOn(poolOf(database), work);

/** Gives the reason, and runs nothing, if this version must not use the database. */
export async function whileCommandRuns<T>(
  database: Database,
  { command, history }: { readonly command: string; readonly history: History },
  work: () => Promise<T>,
): Promise<{ readonly problem: MigrationProblem } | { readonly value: T }> {
  const processId = randomUUID();
  const about = { role: "command", name: `${command} on ${hostname()}` } as const;
  // A question to a person can take longer than the minute after which a silent process counts as gone.
  const signs = startSigns(database, { history, processId, about, neverSettles: true, onFailure: () => {} });
  try {
    // The row first, and the question after it: `contract` can have looked for processes right before the row was there.
    const server = { pool: poolOf(database), engine: database.engine };
    const problem =
      (await announce(database, history, processId, about)) ?? (await askForm(server, readAsApp, "serve"));
    return problem === undefined ? { value: await work() } : { problem };
  } finally {
    await signs.stop();
    await withdraw(database, processId).catch(() => {}); // Then it counts as gone after a minute.
  }
}
