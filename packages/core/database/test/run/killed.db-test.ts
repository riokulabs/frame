// RFC 19 rules 19 to 22, 30 and 61: a run that was killed goes on, and ends as one without a stop.
import assert from "node:assert/strict";
import { test } from "node:test";
import { expand } from "../../src/run/run.ts";
import { engines } from "../support/empty-database.ts";
import { historyOf, letLeaseEnd, namesOf, outcomeOf } from "../support/history.ts";
import { mortal } from "../support/mortal.ts";
import { begun, everything, more, plans } from "../support/stopped-runs.ts";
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
}
