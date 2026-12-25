// RFC 19 rules 24 and 25: a long transaction holds a step up, and not everybody else.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { DatabaseOptions } from "../../src/connect/connect.ts";
import { usualWaits, type Waits } from "../../src/run/carry-out.ts";
import { expand, expandWithin } from "../../src/run/run.ts";
import { engines } from "../support/empty-database.ts";
import { historyOf, namesOf, outcomeOf, start } from "../support/history.ts";
import { mortal } from "../support/mortal.ts";
import { recordsOf } from "../support/records.ts";
import { begun, everything, holding, isWaiting, onlyIndex, plans, until } from "../support/stopped-runs.ts";
import { acme } from "../support/tables.ts";
import { askServer, tablesOnServer } from "../support/tables-on-server.ts";

const short: Waits = { lockMs: 1000, quietMs: 60_000, pausesMs: [300, 300], silentMs: 1000 };
const isDone = "UPDATE sys_migration SET";

test("RFC 19 rules 24 and 25: 1 second, 20 tries with pauses from 2 seconds up to 30, and 4 minutes", () => {
  const thirty = Array.from({ length: 15 }, () => 30_000);
  assert.deepEqual(usualWaits, {
    lockMs: 1000,
    quietMs: 240_000,
    silentMs: 60_000,
    pausesMs: [2000, 4000, 8000, 16_000, ...thirty],
  });
});

/** While another transaction holds both tables. Also when `work` fails, they are free before the database is dropped. */
async function whileHeld(
  t: TestContext,
  database: DatabaseOptions,
  work: (letGo: () => Promise<void>) => Promise<void>,
) {
  const letGo = await holding(t, database);
  try {
    await work(letGo);
  } finally {
    await letGo();
  }
}

/** Reads both tables again and again until `isOver`, and gives how long each time took. */
async function readUntil(database: DatabaseOptions, isOver: () => boolean): Promise<readonly number[]> {
  const took: number[] = [];
  while (!isOver()) {
    const began = performance.now();
    await askServer(database, "SELECT 1 FROM team, ticket");
    took.push(performance.now() - began);
  }
  return took;
}

for (const engine of engines) {
  test(`${engine}: RFC 19 rule 24: a step gives the table back after a second, and gives up after its last try`, async (t) => {
    const history = await historyOf(t, ...plans);
    const [whole, database] = [await begun(t, engine, history), await begun(t, engine, history)];
    await outcomeOf(expand({ database: whole, history }));
    const before = await tablesOnServer(database);
    await whileHeld(t, database, async (letGo) => {
      const run = await mortal(t, database);
      let isOver = false;
      const running = expandWithin({ database: run.options, history }, short).finally(() => {
        isOver = true;
      });
      const took = await readUntil(database, () => isOver);
      const outcome = await running;
      assert.ok(!outcome.ok);
      const [tried = ""] = run.heard.slice(-1);
      const place = outcome.problems[0]?.where[0];
      assert.deepEqual(
        outcome.problems.map(({ code }) => code),
        ["migration.blocked"],
      );
      assert.match(JSON.stringify(place), /ticket|team/);
      assert.equal(run.heard.filter((change) => change === tried).length, 3);
      // Whoever reads waits behind the step, and never longer than for one try.
      const longest = Math.max(...took);
      assert.ok(longest > 500 && longest < 2000, String(longest));
      // What has nothing to do with the table can be there. The two tables that were held are as before.
      const after = await tablesOnServer(database);
      assert.deepEqual([after.ticket, after.team], [before.ticket, before.team]);

      await letGo();
      assert.deepEqual(await outcomeOf(expand({ database, history })), namesOf(history).slice(1));
      assert.deepEqual(await everything(database), await everything(whole));
    });
  });

  test(`${engine}: RFC 19 rules 24 and 30: a run that is told to stop does not wait for its next try`, async (t) => {
    const history = await historyOf(t, ...plans);
    const database = await begun(t, engine, history);
    await whileHeld(t, database, async (letGo) => {
      const stop = new AbortController();
      const waits = { ...short, pausesMs: [600_000] };
      const running = expandWithin({ database, history, signal: stop.signal }, waits);
      const rejected = assert.rejects(running, /told to stop/);
      await until("the step waits", () => isWaiting(database));
      await until("the step gave the table back", async () => !(await isWaiting(database)));
      stop.abort(new Error("told to stop"));
      await rejected;
      await letGo();
      assert.deepEqual(await outcomeOf(expand({ database, history })), namesOf(history).slice(1));
    });
  });

  test(`${engine}: RFC 19 rule 19: a run waits for a change that somebody else began, and says so when that takes too long`, async (t) => {
    const history = await historyOf(t, ...plans);
    const database = await begun(t, engine, history);
    await whileHeld(t, database, async (letGo) => {
      const change = askServer(database, "ALTER TABLE ticket ADD COLUMN of_others INTEGER");
      await until("the change of somebody else waits", () => isWaiting(database));
      const run = await mortal(t, database);
      const outcome = await expandWithin({ database: run.options, history }, { ...short, quietMs: 500 });
      assert.ok(!outcome.ok);
      const [problem, ...more] = outcome.problems;
      assert.deepEqual([problem?.code, problem?.where, more], ["migration.blocked", [{ place: "the database" }], []]);
      assert.match(problem?.message ?? "", /another change of a table/);
      assert.deepEqual(run.heard, []);
      await letGo();
      await change;
      assert.deepEqual(await outcomeOf(expand({ database, history })), namesOf(history).slice(1));
    });
  });

  if (engine === "postgres") {
    test("postgres: RFC 19 rule 25: an index waits for a long transaction, and writes go on", async (t) => {
      const { history, database } = await start(t, engine, ...onlyIndex);
      await whileHeld(t, database, async (letGo) => {
        const run = await mortal(t, database);
        const running = outcomeOf(expandWithin({ database: run.options, history }, { ...short, lockMs: 1 }));
        await until("the index waits", () => isWaiting(database));
        const began = performance.now();
        for (const number of [1, 2, 3]) {
          await recordsOf(database).add("ticket", acme, number);
        }
        assert.ok(performance.now() - began < 1000);
        assert.ok(await isWaiting(database), "the index did not wait any more");
        await letGo();
        assert.deepEqual(await running, namesOf(history).slice(1));
        assert.equal(run.heard.length, 2, run.heard.join());
      });
    });

    test("postgres: RFC 19 rule 25: an index that waited too long is not tried again, and the next run builds it", async (t) => {
      const { history, database } = await start(t, engine, ...onlyIndex);
      await whileHeld(t, database, async (letGo) => {
        const run = await mortal(t, database);
        const outcome = await expandWithin({ database: run.options, history }, { ...short, quietMs: 200 });
        assert.ok(!outcome.ok);
        assert.deepEqual(
          outcome.problems.map(({ code }) => code),
          ["migration.blocked"],
        );
        assert.equal(run.heard.length, 1, run.heard.join());
        await letGo();
        const next = await mortal(t, database);
        assert.deepEqual(await outcomeOf(expand({ database: next.options, history })), namesOf(history).slice(1));
        assert.deepEqual(next.heard.at(-1), isDone);
        const whole = await start(t, engine, ...onlyIndex);
        await outcomeOf(expand(whole));
        assert.deepEqual(await tablesOnServer(database), await tablesOnServer(whole.database));
      });
    });
  }
}
