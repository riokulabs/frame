// RFC 19 rules 19 to 22, 30 and 61: a run that was killed goes on, and ends as one without a stop.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DatabaseOptions } from "../../src/connect/connect.ts";
import { contract, expand } from "../../src/run/run.ts";
import { age, allRules, columns, day, withAllRules } from "../support/contracting.ts";
import { engines } from "../support/empty-database.ts";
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
