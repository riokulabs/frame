// What a migration does with the rows of `takes` for records that are there already: it counts what is given out twice, works out
// all rows of an entry anew, and removes those of an entry that is gone.
import type { Engine } from "../connect/connect.ts";
import { entriesAnew } from "../plan/plan.ts";
import { quoted, type Table } from "../tables/tables.ts";
import { type Finished, type Run, untilFree, type Walk } from "./carry-out.ts";
import type { RecordWork } from "./fill.ts";
import { RunStopped } from "./lease.ts";
import { type Page, walkPages, workspacesIn } from "./pages.ts";
import type { Step } from "./steps.ts";
import { isSame } from "./stored-tables.ts";

type One = Finished[number];
type Turn = Parameters<Walk>[0];
const keyOf = ({ task: { collection, entry } }: Extract<Step, { kind: "take" | "give-back" }>) =>
  `${collection.owner}.${entry}`;

/** First every record of the collection, and then the rows whose record is gone. An older release removes it without its row. */
export function takeAll(
  { engine, waits }: Pick<Run, "engine" | "waits">,
  step: Extract<Step, { kind: "take" }>,
  work: RecordWork,
  one: One,
): Walk {
  const { model } = one.migration;
  const table = quoted(engine, step.table);
  const mark = engine === "postgres" ? "$1" : "?";
  // Those who give out something at this moment go first. A page can be done twice.
  const each =
    (signal: AbortSignal | undefined) =>
    ({ workspaceId, ids }: Page, turn: Turn) =>
      untilFree(
        async () => {
          await turn(async () => {});
          await work.takeAnew({ workspaceId, ...step.task, ids }, model);
        },
        step,
        waits,
        signal,
      );
  const noRecord = `NOT EXISTS (SELECT 1 FROM ${table} AS r WHERE r.workspace_id = t.workspace_id AND r.id = t.record)`;
  const records = { from: `${table} AS r`, workspace: "r.workspace_id", id: "r.id" };
  const left = {
    ...{ from: "sys_taken AS t", workspace: "t.workspace_id", id: "t.record" },
    where: { text: `t.entry = ${mark} AND ${noRecord}`, value: keyOf(step) },
  };
  return async (turn, signal) => {
    await walkPages(engine, records, each(signal))(turn, signal);
    await walkPages(engine, left, each(signal))(turn, signal);
  };
}

/** Nobody reads these rows as those of the entry any more, but they would go on counting for the thing. */
export function giveBack(engine: Engine, step: Extract<Step, { kind: "give-back" }>): Walk {
  const mark = (place: number) => (engine === "postgres" ? `$${place}` : "?");
  return walkPages(
    engine,
    {
      ...{ from: "sys_taken", workspace: "workspace_id", id: "record" },
      where: { text: `entry = ${mark(1)}`, value: keyOf(step) },
    },
    async ({ workspaceId, ids }, turn) => {
      const records = ids.map((_, index) => mark(index + 3)).join(", ");
      const text = `DELETE FROM sys_taken WHERE entry = ${mark(1)} AND workspace_id = ${mark(2)} AND record IN (${records})`;
      await turn((query) => query(text, [keyOf(step), workspaceId, ...ids]));
    },
  );
}

/**
 * Throws if the records take more than there is, together with those of the entries that count already. `tables` are those that are
 * there now. A field that has no value yet counts with the one that this migration will write.
 */
export async function refuseGivenOutTwice(
  turn: Turn,
  engine: Engine,
  work: RecordWork | undefined,
  one: One,
  tables: readonly Table[],
): Promise<void> {
  const { model, changes } = one.migration;
  const entries = entriesAnew(one.migration);
  const own = tables.filter(
    (table) => table.folds === undefined && entries.some(({ collection }) => isSame(collection, table.collection)),
  );
  if (own.length === 0 || work === undefined) {
    return;
  }
  const fills = changes.flatMap(({ collection, field, fill: value }) =>
    field === undefined || value === undefined ? [] : [{ collection, field, value }],
  );
  let records = 0;
  const names = own.map(({ name }) => quoted(engine, name));
  for (const workspaceId of await workspacesIn(turn, engine, names)) {
    // Counting takes long, so this asks for the lease once more.
    await turn(async () => {});
    records += await work.givenOutTwice({ workspaceId, entries, fills, tables }, model);
  }
  if (records > 0) {
    throw new RunStopped({
      code: "migration.given_out_twice",
      message:
        `More is given out already than there is: ${records} records take something at the same time as others. ` +
        `So ${one.name} cannot promise that each thing goes to one of them.`,
      where: [{ file: `migrations/${one.name}.json` }, ...entries.map(({ entry }) => ({ place: `takes: ${entry}` }))],
      fix: "Move or cancel some of these records, and run this again. What is over does not count.",
    });
  }
}
