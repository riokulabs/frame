// Finds the records whose field is empty, and passes them on to be filled (RFC 19 rules 18, 31 and 32).
import type { Json } from "@unpublished/contracts";
import type { Model, Ref } from "@unpublished/schema";
import type { Engine } from "../connect/connect.ts";
import { quoted } from "../tables/tables.ts";
import type { Walk } from "./carry-out.ts";
import type { Step } from "./steps.ts";

export interface FillTask {
  readonly workspaceId: string;
  readonly collection: Ref;
  readonly field: Ref;
  readonly value: Json;
  /** 1,000 at most. */
  readonly ids: readonly string[];
}
/** What a run cannot do itself, because it changes records. */
export interface RecordWork {
  /**
   * In one transaction, and only those that are still empty then. `model` is that of the migration that runs: a later one
   * can have more columns, or miss this field.
   */
  fill(task: FillTask, model: Model): Promise<void>;
}

const mostAtOnce = 1000;
/** Behind the last record of the page before, written so that the engine finds the place through the primary key. */
const behind = {
  postgres: { text: "(workspace_id, id) > ($1, $2)", values: (workspace: string, id: string) => [workspace, id] },
  mariadb: {
    text: "(workspace_id > ? OR (workspace_id = ? AND id > ?))",
    values: (workspace: string, id: string) => [workspace, workspace, id],
  },
};

/**
 * The next page begins behind the last one, also when `work` left a record empty. So this comes to an end. What an older
 * release adds meanwhile is filled while contracting.
 */
export function fillRecords(
  engine: Engine,
  { table, column, task }: Extract<Step, { kind: "fill" }>,
  work: RecordWork,
  model: Model,
): Walk {
  const { text, values } = behind[engine];
  const empty = `SELECT workspace_id, id FROM ${quoted(engine, table)} WHERE ${quoted(engine, column)} IS NULL`;
  const order = `ORDER BY workspace_id, id LIMIT ${mostAtOnce}`;
  return async (turn, signal) => {
    let last: readonly [workspace: string, id: string] | undefined;
    for (let isEnd = false; !isEnd; ) {
      const { rows } = await turn((query) =>
        last === undefined ? query(`${empty} ${order}`, []) : query(`${empty} AND ${text} ${order}`, values(...last)),
      );
      const found = rows.map(({ workspace_id, id }) => [String(workspace_id), String(id)] as const);
      for (const [workspaceId, some] of Map.groupBy(found, ([workspace]) => workspace)) {
        signal?.throwIfAborted();
        // Reading a large table takes long, so this asks for the lease once more.
        await turn(async () => {});
        await work.fill({ workspaceId, ...task, ids: some.map(([, id]) => id) }, model);
      }
      last = found.at(-1);
      isEnd = found.length < mostAtOnce;
    }
  };
}
