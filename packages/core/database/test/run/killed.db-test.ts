// RFC 19 rules 19 to 22, 30 and 61: a run that was killed goes on, and ends as one without a stop.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DatabaseOptions } from "../../src/connect/connect.ts";
import { usualWaits } from "../../src/run/carry-out.ts";
import { expand, expandWithin } from "../../src/run/run.ts";
import { engines } from "../support/empty-database.ts";
import { historyOf, letLeaseEnd, namesOf, outcomeOf } from "../support/history.ts";
import { byHand, laterForms } from "../support/later-forms.ts";
import { mortal } from "../support/mortal.ts";
import { begun, everything, more, plans } from "../support/stopped-runs.ts";
import { acme, idOf } from "../support/tables.ts";
import { askServer, tablesOnServer } from "../support/tables-on-server.ts";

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
        if (heard.length === 0) {
          assert.deepEqual(await outcomeOf(expand({ database, history: files })), ["migration.running"]);
        }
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

  test(`${engine}: S-076.2 the framework brings its own tables along, also when it is killed at any step, and no row is lost`, async (t) => {
    const history = await historyOf(t, ...plans.slice(0, 1));
    const upgrade = (options: DatabaseOptions) => expandWithin({ database: options, history }, usualWaits, laterForms);
    const made = async () => {
      const database = await begun(t, engine, history);
      const now = "'2026-12-23 10:00:00'";
      // More than two groups that are filled at once.
      const rows = Array.from(
        { length: 2100 },
        (_, at) => `('${acme}', '${idOf(at + 1)}', 'person', 'active', 1, 1, ${now}, ${now})`,
      );
      await askServer(
        database,
        `INSERT INTO sys_member (workspace_id, id, kind, state, version, edit_version, created_at, updated_at) VALUES ${rows.join(", ")}`,
      );
      return database;
    };
    const members = (database: DatabaseOptions) =>
      askServer(
        database,
        "SELECT kind, state, label, shade, count(*) AS number FROM sys_member GROUP BY kind, state, label, shade",
      ).then((rows) => rows.map((row) => ({ ...row, number: Number(row["number"]) })));
    const calm = await made();
    const watched = await mortal(t, calm);
    assert.deepEqual(await upgrade(watched.options), { ok: true, done: [], framework: laterForms.forms });
    // Each group is filled with the same words.
    const steps = [...new Set(watched.heard)].filter((change) => change !== isDone);
    assert.equal(steps.length, 6, steps.join("\n"));

    const database = await made();
    for (const at of steps) {
      for (const when of ["before", "after"] as const) {
        const { options } = await mortal(t, database, { at, when });
        await assert.rejects(upgrade(options), wasCut, `${when} ${at}`);
        await askServer(database, letLeaseEnd);
      }
    }
    const last = await upgrade(database);
    assert.ok(last.ok && last.done.length === 0, JSON.stringify(last));
    const filled = [{ kind: "person", state: "active", label: "a person", shade: "grey", number: 2100 }];
    assert.deepEqual([await members(calm), await members(database)], [filled, filled]);
    const asNew = await begun(t, engine, history);
    await askServer(asNew, ...byHand[engine]);
    const tables = await tablesOnServer(asNew);
    assert.deepEqual([await tablesOnServer(calm), await tablesOnServer(database)], [tables, tables]);
    const form = async () =>
      Object.values((await askServer(database, "SELECT begun, expanded, oldest FROM sys_form"))[0] ?? {});
    assert.deepEqual((await form()).map(Number), [3, 3, 1]);
    assert.deepEqual(await upgrade(database), { ok: true, done: [] }, "a second time");
  });

  test(`${engine}: S-076.2 a version that was skipped is named, and nothing has changed`, async (t) => {
    const history = await historyOf(t, ...plans.slice(0, 1));
    const database = await begun(t, engine, history);
    const before = await everything(database);
    const known = { ...laterForms, reaches: { form: 2, version: "2.0.0" } };
    const outcome = await expandWithin({ database, history }, usualWaits, known);
    assert.ok(!outcome.ok);
    const [problem] = outcome.problems;
    assert.equal(problem?.code, "migration.version_skipped");
    assert.match(problem.fix, /^Install version 2\.0\.0 first/);
    assert.deepEqual(await everything(database), before);
  });
}
