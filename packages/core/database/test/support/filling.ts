// Fills records as `data` will do it, past the framework, and keeps what it was given.
import assert from "node:assert/strict";
import type { DatabaseOptions } from "../../src/connect/connect.ts";
import type { FillTask, RecordWork } from "../../src/run/fill.ts";
import { quoted } from "../../src/tables/tables.ts";
import { askServer } from "./tables-on-server.ts";

/** `columns` has the column of each field, by its ID. `after` runs when a call has done its work. */
export function fillingIn(
  database: DatabaseOptions,
  columns: Readonly<Record<string, string>>,
  after: (calls: number) => Promise<void> | void = () => {},
) {
  const given: FillTask[] = [];
  const work: RecordWork = {
    async fill(task) {
      given.push(task);
      const column = quoted(database.engine, columns[task.field.id] ?? "");
      const value = typeof task.value === "string" ? `'${task.value}'` : String(task.value);
      const ids = task.ids.map((id) => `'${id}'`).join(", ");
      await askServer(
        database,
        `UPDATE ticket SET ${column} = ${value}, version = version + 1
         WHERE workspace_id = '${task.workspaceId}' AND id IN (${ids}) AND ${column} IS NULL`,
      );
      await after(given.length);
    },
    takeAnew: async () => assert.fail("Nothing is taken here."),
    givenOutTwice: async () => assert.fail("Nothing is given out here."),
    readForCode: async () => assert.fail("No code is run here."),
    saveWorkedOut: async () => assert.fail("No code is run here."),
  };
  return { work, given };
}
