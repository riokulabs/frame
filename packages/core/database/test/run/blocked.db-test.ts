// RFC 19 rules 24 and 25: a long transaction holds a step up, and not everybody else.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { DatabaseOptions } from "../../src/connect/connect.ts";
import type { Waits } from "../../src/run/carry-out.ts";
import { expand, expandWithin } from "../../src/run/run.ts";
import { engines } from "../support/empty-database.ts";
import { historyOf, namesOf, outcomeOf } from "../support/history.ts";
import { mortal } from "../support/mortal.ts";
import { begun, everything, holding, plans } from "../support/stopped-runs.ts";
import { askServer, tablesOnServer } from "../support/tables-on-server.ts";

const short: Waits = { lockMs: 1000, quietMs: 60_000, pausesMs: [300, 300], silentMs: 1000 };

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

  if (engine === "postgres") {
  }
}
