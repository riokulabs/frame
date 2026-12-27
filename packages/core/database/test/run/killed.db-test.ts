// RFC 19 rules 19 to 22, 30 and 61: a run that was killed goes on, and ends as one without a stop.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DatabaseOptions } from "../../src/connect/connect.ts";
import { usualWaits } from "../../src/run/carry-out.ts";
import { contract, contractWithin, expand, expandWithin } from "../../src/run/run.ts";
import { quoted } from "../../src/tables/tables.ts";
import { age, allRules, columns, day, withAllRules } from "../support/contracting.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { fillingIn } from "../support/filling.ts";
import {
  expected,
  historyOf,
  journalOn,
  letLeaseEnd,
  namesOf,
  outcomeOf,
  startWith,
  withSameKeys,
} from "../support/history.ts";
import { byHand, laterForms } from "../support/later-forms.ts";
import { mortal } from "../support/mortal.ts";
import { recordsOf } from "../support/records.ts";
import { begun, everything, more, plans } from "../support/stopped-runs.ts";
import { acme, birch, idOf } from "../support/tables.ts";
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
        "SELECT kind, state, trial_label, trial_shade, count(*) AS number FROM sys_member GROUP BY kind, state, trial_label, trial_shade",
      ).then((rows) => rows.map((row) => ({ ...row, number: Number(row["number"]) })));
    const calm = await made();
    const watched = await mortal(t, calm);
    assert.deepEqual(await upgrade(watched.options), { ok: true, done: [], framework: laterForms.forms });
    // Groups in the middle are filled with the same words.
    const steps = [...new Set(watched.heard)].filter((change) => change !== isDone);
    assert.equal(steps.length, 9, steps.join("\n"));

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
    const filled = [{ kind: "person", state: "active", trial_label: "a person", trial_shade: "grey", number: 2100 }];
    assert.deepEqual([await members(calm), await members(database)], [filled, filled]);
    const asNew = await begun(t, engine, history);
    await askServer(asNew, ...byHand[engine]);
    const tables = await tablesOnServer(asNew);
    assert.deepEqual([await tablesOnServer(calm), await tablesOnServer(database)], [tables, tables]);
    const form = async () =>
      Object.values((await askServer(database, "SELECT begun, expanded, oldest FROM sys_form"))[0] ?? {});
    assert.deepEqual((await form()).map(Number), [3, 3, 1]);
    const ended = (await journalOn(database)).filter(
      ({ name, step, finished }) => /^form /.test(String(name)) && step === "end" && finished,
    );
    assert.deepEqual(
      ended.map(({ name }) => name),
      ["form 2", "form 3"],
    );
    assert.deepEqual(await upgrade(database), { ok: true, done: [] }, "a second time");
    // The first run of the old version was cut off behind this table, and the new one ends it.
    const cut = await emptyDatabase(t, engine);
    const { options } = await mortal(t, cut, { at: `TABLE ${quoted(engine, "sys_member")}`, when: "after" });
    await assert.rejects(expand({ database: options, history }), wasCut);
    await askServer(cut, letLeaseEnd);
    assert.ok((await upgrade(cut)).ok);
    assert.deepEqual(await tablesOnServer(cut), tables);
    const [numbers = {}] = await askServer(cut, "SELECT begun, expanded, oldest FROM sys_form");
    assert.deepEqual(Object.values(numbers).map(Number), [3, 3, 1]);
    // A new one never had what the versions before look for.
    const fresh = await emptyDatabase(t, engine);
    assert.ok((await upgrade(fresh)).ok);
    const [row = {}] = await askServer(fresh, "SELECT begun, expanded, oldest FROM sys_form");
    assert.deepEqual(Object.values(row).map(Number), [3, 3, 3]);
  });

  test(`${engine}: S-076.4 contracting our own tables goes on when it is killed at any step, and no member is lost`, async (t) => {
    const history = await historyOf(t, ...plans.slice(0, 1));
    const made = async () => {
      const { database, add } = await startWith(t, engine, history);
      assert.ok((await expandWithin({ database, history }, usualWaits, laterForms)).ok);
      // As the version before writes it: without the new value.
      await add("sys_member", acme, 1, { kind: "person", state: "active" });
      await Promise.all(["form 2", "form 3"].map((name) => age(database, day, name)));
      return database;
    };
    const finishIn = (database: DatabaseOptions) => contractWithin({ database, history }, usualWaits, laterForms);
    const state = async (database: DatabaseOptions) => ({
      tables: await tablesOnServer(database),
      members: (await askServer(database, "SELECT id, state, trial_label FROM sys_member")).map((row) => ({ ...row })),
      form: Object.values((await askServer(database, "SELECT begun, expanded, oldest FROM sys_form"))[0] ?? {}).map(
        Number,
      ),
    });
    const calm = await made();
    const watched = await mortal(t, calm);
    assert.deepEqual(await finishIn(watched.options), { ok: true, done: [], framework: laterForms.forms });
    const whole = await state(calm);
    assert.deepEqual(whole.members, [{ id: idOf(1), state: "active", trial_label: "a person" }]);
    assert.deepEqual(whole.form, [3, 3, 3]);
    assert.ok(!Object.keys(whole.tables).includes("sys_trial_note"));
    const steps = [...new Set(watched.heard)].filter((change) => change !== isDone);
    assert.ok(steps.length >= 4, steps.join("\n"));

    const database = await made();
    for (const at of steps) {
      for (const when of ["before", "after"] as const) {
        const { options } = await mortal(t, database, { at, when });
        await assert.rejects(finishIn(options), wasCut, `${when} ${at}`);
        await askServer(database, letLeaseEnd);
      }
    }
    assert.ok((await finishIn(database)).ok);
    assert.deepEqual(await state(database), whole);
    assert.deepEqual(await finishIn(database), { ok: true, done: [] }, "a second time");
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

  test(`${engine}: S-027.3 contracting that is cut off before and after each change ends with the same tables, and loses no record`, async (t) => {
    const { finished } = await historyOf(t, ...allRules);
    const history = { finished };
    const names = namesOf(history);
    const made = async () => {
      const { database, add } = await startWith(t, engine, history);
      for (const workspace of [acme, birch]) {
        await add("sys_member", workspace, 1, { kind: "person", state: "active" });
        await add("nps__score", workspace, 1, { text: "ten" });
        await add("ticket", workspace, 1, { code: "a", csat_agent_id: idOf(1), nps_rank: 9 });
        await add("ticket", workspace, 2, { code: "b" });
      }
      const { work } = fillingIn(database, columns);
      assert.deepEqual(await outcomeOf(expand({ database, history, work })), names.slice(1));
      await Promise.all(names.slice(1).map((name) => age(database, day, name)));
      return { database, work };
    };
    const kept = async (database: DatabaseOptions) => ({
      tickets: await askServer(
        database,
        "SELECT workspace_id, id, code, csat_agent_id, nps_rank, place, lead_id FROM ticket ORDER BY workspace_id, id",
      ),
      scores: await recordsOf(database).all("nps__score"),
      members: await recordsOf(database).all("sys_member"),
    });
    const calm = await made();
    const before = await kept(calm.database);
    const watched = await mortal(t, calm.database);
    const [, second, third] = names;
    assert.deepEqual(await outcomeOf(contract({ ...calm, database: watched.options, history })), [second, third]);
    const steps = watched.heard.filter((change) => change !== isDone);
    assert.ok(steps.length >= 5, steps.join("\n"));
    const tables = withSameKeys(await expected(t, engine, withAllRules));
    assert.deepEqual(withSameKeys(await tablesOnServer(calm.database)), tables);
    assert.deepEqual(await kept(calm.database), before);

    const { database, work } = await made();
    for (const at of steps) {
      for (const when of ["before", "after"] as const) {
        const { options } = await mortal(t, database, { at, when });
        await assert.rejects(contract({ database: options, history, work }), wasCut, `${when} ${at}`);
        await askServer(database, letLeaseEnd);
      }
    }
    assert.deepEqual(await outcomeOf(contract({ database, history, work })), [third]);
    assert.deepEqual(withSameKeys(await tablesOnServer(database)), tables);
    assert.deepEqual(await kept(database), before);
    assert.deepEqual(await journalOn(database), await journalOn(calm.database));
  });
}
