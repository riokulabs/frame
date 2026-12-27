// RFC 19 rules 19 to 22, 30 and 61: a run that was killed goes on, and ends as one without a stop.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { DatabaseOptions } from "../../src/connect/connect.ts";
import { expand } from "../../src/run/run.ts";
import { engines } from "../support/empty-database.ts";
import { historyOf, letLeaseEnd, namesOf, outcomeOf } from "../support/history.ts";
import { mortal } from "../support/mortal.ts";
import {
  begun,
  everything,
  holding,
  more,
  plans,
  until,
} from "../support/stopped-runs.ts";
import { askServer } from "../support/tables-on-server.ts";

const wasCut = { code: "database.unavailable" };
const isDone = "UPDATE sys_migration SET";
/** Doing these a second time changes nothing, so the next run does not look whether the dead one did them. */
const isHarmless = /SET DEFAULT|DROP NOT NULL|MODIFY COLUMN|VALIDATE CONSTRAINT/;
const twice = (changes: readonly string[], what: RegExp) =>
  changes.flatMap((change) => (what.test(change) ? [change, change] : [change]));

for (const engine of engines) {
  test(`${engine}: RFC 19 rules 16, 20 and 21: cut off before and after each change, it ends as one without a stop`, async (t) => {
    const history = await historyOf(t, ...plans);
    const longer = await historyOf(t, ...plans, more);
    const withMore = { finished: [...history.finished, ...longer.finished.slice(2)] };
    const whole = await begun(t, engine, history);
    const calm = await mortal(t, whole);
    await outcomeOf(expand({ database: calm.options, history }));
    const steps = calm.heard.filter((change) => change !== isDone);
    assert.ok(steps.length >= 9, steps.join("\n"));
    assert.deepEqual(await outcomeOf(expand({ database: whole, history: withMore })), namesOf(withMore).slice(2));

    const database = await begun(t, engine, history);
    const heard: string[] = [];
    let files = history;
    for (const at of steps) {
      for (const when of ["before", "after"] as const) {
        const { options, heard: now } = await mortal(t, database, { at, when });
        await assert.rejects(expand({ database: options, history: files }), wasCut, `${when} ${at}`);
        assert.deepEqual(await outcomeOf(expand({ database, history: files })), ["migration.running"]);
        heard.push(...now);
        await askServer(database, letLeaseEnd);
        // From now on there is one more in the files.
        files = withMore;
      }
    }
    const last = await mortal(t, database);
    assert.deepEqual(await outcomeOf(expand({ database: last.options, history: files })), namesOf(files).slice(1));
    // The last step came to its end, and not into the journal.
    heard.push(...last.heard.slice(0, last.heard.indexOf(isDone)));
    // Whatever cannot be done twice came to the server once.
    assert.deepEqual(
      heard.filter((change) => change !== isDone),
      twice(steps, isHarmless),
    );
    assert.deepEqual(await everything(database), await everything(whole));
  });

  if (engine === "postgres") {
    const indexes = `SELECT c.relname AS "table", x.relname AS name, i.indisvalid AS valid FROM pg_index i
      JOIN pg_class x ON x.oid = i.indexrelid JOIN pg_class c ON c.oid = i.indrelid
      WHERE x.relname LIKE 'sys_ix_ticket%'`;
    const breakBuild = `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
      WHERE datname = current_database() AND query LIKE 'CREATE INDEX%' AND pid <> pg_backend_pid()`;
    /**
     * The server drops the connection when the index is there, and not valid yet. `before` runs right before that. A run
     * that only loses its connection connects again, and drops the index itself.
     */
    async function leaveInvalid(
      t: TestContext,
      database: DatabaseOptions,
      build: () => Promise<unknown>,
      before = () => {},
    ) {
      const letGo = await holding(t, database);
      const building = build();
      await until("the index is there", async () => (await askServer(database, indexes)).some(({ valid }) => !valid));
      before();
      await askServer(database, breakBuild);
      await building;
      await letGo();
    }
  }
}
