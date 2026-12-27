// What is looked at before a run changes anything, and also when nobody wants to change something: whether this is the database of
// this app, and where its list of companies is.
import type { Engine, Pool } from "../connect/connect.ts";
import type { MigrationProblem } from "../plan/plan.ts";
import { type Finished, hashOf } from "./carry-out.ts";
import { type ControlFound, elsewhereIn, lookAtControl, notMoved } from "./control.ts";
import { askForm, type FormRange } from "./form.ts";
import { type Line, namesOnServer, onServer, readJournal } from "./journal.ts";
import { RunStopped } from "./lease.ts";
import { madeBefore } from "./months.ts";

const stop = (problem: MigrationProblem) => new RunStopped(problem);

export interface ControlList {
  readonly control: Pool;
  readonly found: ControlFound;
}

/** Of an app with many companies. Stops a run that would make a second list. */
export async function listOf(
  pool: Pool,
  control: Pool | undefined,
  engine: Engine,
  range?: FormRange,
): Promise<ControlList | undefined> {
  if (control === undefined) {
    const elsewhere = await onServer(pool, engine, (query) => elsewhereIn(query, engine));
    if (elsewhere !== undefined) {
      throw stop(elsewhere);
    }
    return undefined;
  }
  const looked = await lookAtControl(
    { pool, engine },
    { pool: control, engine },
    { ask: onServer, use: "change", ...(range && { range }) },
  );
  if ("problem" in looked) {
    throw stop(looked.problem);
  }
  return { control, found: looked.found };
}

/** Rule 27, for a hash in the journal that no file has. */
export function refuseUnknown(lines: readonly Line[], finished: Finished): void {
  const known = new Set(finished.map(({ migration }) => hashOf(migration)));
  if (lines.some(({ migration }) => !known.has(migration))) {
    throw stop({
      code: "migration.changed",
      message: "This database has a migration that is not among the files of the app.",
      where: [{ file: "migrations" }],
      fix: "Check that this is the database of this app. If it is, bring the file back from Git.",
    });
  }
}

/** Whether this database is one of this app, and of a version that this framework knows. */
export async function refuseOther(pool: Pool, engine: Engine, finished: Finished, range?: FormRange): Promise<void> {
  const problem = await askForm({ pool, engine }, onServer, "change", range);
  if (problem !== undefined) {
    throw stop(problem);
  }
  await onServer(pool, engine, async (query) => {
    if ((await namesOnServer(query, engine)).has("sys_migration")) {
      refuseUnknown(await readJournal(query), finished);
    }
    const before = await madeBefore(query, engine);
    if (before !== undefined) {
      throw stop(before);
    }
  });
}

/** Only `expand` gives an app many companies. */
export function refuseNotMoved(list: ControlList | undefined): void {
  if (list !== undefined && list.found.next !== "none") {
    throw stop(notMoved);
  }
}
