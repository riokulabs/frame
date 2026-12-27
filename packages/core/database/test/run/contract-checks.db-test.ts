// RFC 19 rules 42 to 46 and 50: contracting begins only when nobody needs any more what was there before.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DatabaseOptions } from "../../src/connect/connect.ts";
import { usualWaits } from "../../src/run/carry-out.ts";
import { announce, contract, contractWithin, withdraw } from "../../src/run/run.ts";
import {
  adding,
  age,
  ago,
  answer,
  as,
  columns,
  day,
  everything,
  expanded,
  first,
  release,
  stricter,
} from "../support/contracting.ts";
import { engines, onceOf } from "../support/empty-database.ts";
import { fillingIn } from "../support/filling.ts";
import { journalOn, namesOf, outcomeOf } from "../support/history.ts";
import { secret } from "../support/stopped-runs.ts";
import { acme, birch, idOf } from "../support/tables.ts";
import { askServer } from "../support/tables-on-server.ts";

const once = onceOf(test);

/** What the run says, whole. */
async function refused(options: Parameters<typeof contract>[0]) {
  const outcome = await contract(options);
  assert.ok(!outcome.ok, JSON.stringify(outcome));
  assert.equal(outcome.problems.length, 1);
  return outcome.problems[0] ?? assert.fail();
}
const linesOf = async (database: DatabaseOptions, name: string) =>
  (await journalOn(database)).filter((line) => line.part === "contract" && line.name === name).map(({ step }) => step);

for (const engine of engines) {
  once(
    `${engine}: RFC 19 rules 43 to 45: each check in its order, and what fails leaves everything as it was`,
    async (t) => {
      const { database, history, add, change, last, names, filling } = await expanded(t, engine, first, stricter);
      const run = { database, history, work: filling.work };
      // 25 in one workspace and 2 in the other have a code that is there twice, and one has the same in a third place.
      for (let number = 1; number <= 25; number += 1) {
        await add("ticket", acme, number, { code: secret, place: "north" });
      }
      await add("ticket", birch, 1, { code: secret, place: "north" });
      await add("ticket", birch, 2, { code: "a", place: "north" });
      await add("ticket", birch, 3, { code: "a", place: "north" });
      const before = await everything(database);
      const old = release(history, 1);
      await as(database, (one) => announce(one, old, idOf(1)));

      const inUse = await refused(run);
      assert.equal(inUse.code, "migration.still_in_use");
      assert.deepEqual(inUse.where, [{ file: `migrations/${last}.json` }, { place: `release ${names[0]}` }]);
      assert.deepEqual(await everything(database), before);

      await as(database, (one) => withdraw(one, idOf(1)));
      const early = await refused(run);
      assert.equal(early.code, "migration.too_early");
      assert.match(early.fix, /^Wait until \d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z, /);
      assert.deepEqual(await everything(database), before);

      await age(database, day, last);
      const left = await refused(run);
      assert.equal(left.code, "migration.records_left");
      assert.match(left.message, /ticket\.code has the value of another record \(27\)/);
      const places = Array.from({ length: 20 }, (_, index) => ({
        place: `ticket.code: workspace ${acme}, record ${idOf(index + 1)}`,
      }));
      assert.deepEqual(left.where, [{ file: `migrations/${last}.json` }, ...places]);
      assert.doesNotMatch(JSON.stringify(left), /a secret/);
      assert.deepEqual(await everything(database), before);
      assert.equal(await answer(database, old), "fits");

      // With all checks passed, this version stops before the first rule that it would make binding.
      for (let number = 1; number <= 25; number += 1) {
        await change("ticket", acme, number, { code: `a${number}` });
      }
      await change("ticket", birch, 3, { code: null });
      const now = await everything(database);
      assert.equal((await refused(run)).code, "migration.unsupported_change");
      assert.deepEqual(await everything(database), now);
      assert.equal(await answer(database, old), "fits");
    },
  );

  once(`${engine}: a silent process may still live, so it counts as gone only after it was watched`, async (t) => {
    const { database, history } = await expanded(t, engine, first, adding[0]);
    await as(database, (one) => announce(one, release(history, 1), idOf(1)));
    // As after an outage of the database: its row is old, and nobody knows yet whether it comes back.
    await askServer(database, `UPDATE sys_process SET seen_at = ${ago[engine](120)}`);
    await age(database, day, namesOf(history)[1] ?? "");
    const rows = () => askServer(database, "SELECT id FROM sys_process");
    const watching = (silentMs: number) => contractWithin({ database, history }, { ...usualWaits, silentMs });

    const running = outcomeOf(watching(1500));
    await new Promise((go) => setTimeout(go, 700));
    assert.equal((await rows()).length, 1);
    await as(database, (one) => announce(one, release(history, 1), idOf(1)));
    assert.deepEqual(await running, ["migration.still_in_use"]);

    await askServer(database, `UPDATE sys_process SET seen_at = ${ago[engine](120)}`);
    const began = performance.now();
    assert.deepEqual(await outcomeOf(watching(500)), namesOf(history).slice(1));
    assert.ok(performance.now() - began >= 500);
    assert.deepEqual(await rows(), []);
  });

  once(`${engine}: (S) RFC 19 rule 43: a release that is in no file counts as one that needs the old`, async (t) => {
    const { database, history, last } = await expanded(t, engine, first, adding[0]);
    await age(database, day, last);
    const before = await everything(database);
    const strange = "sha256:\u001b[31mred";
    for (const [hash, shown] of [
      [strange, 'release "sha256:\\u001b[31mred"'],
      ["", "release "],
    ] as const) {
      await askServer(
        database,
        "DELETE FROM sys_process",
        `INSERT INTO sys_process (id, migration, seen_at) VALUES ('${idOf(1)}', '${hash}', ${ago[engine](0)})`,
      );
      const problem = await refused({ database, history });
      assert.equal(problem.code, "migration.still_in_use");
      assert.ok(JSON.stringify(problem.where[1]).startsWith(JSON.stringify({ place: shown }).slice(0, -2)));
    }
    assert.deepEqual(await everything(database), before);
    // It said nothing for a minute, so it is gone.
    await askServer(database, `UPDATE sys_process SET seen_at = ${ago[engine](60)}`);
    const watched = contractWithin({ database, history }, { ...usualWaits, silentMs: 1 });
    assert.deepEqual(await outcomeOf(watched), [last]);
  });

  once(
    `${engine}: RFC 19 rules 3, 39 and 45: what the older release made is filled first, and it can go on`,
    async (t) => {
      const { database, history, add, last } = await expanded(t, engine, first, stricter);
      await age(database, day, last);
      for (let number = 1; number <= 50; number += 1) {
        await add("ticket", acme, number);
      }
      const old = release(history, 1);
      // A process of either release that starts while the run has begun.
      const heard: string[] = [];
      const { work, given } = fillingIn(database, columns, async () => {
        heard.push(await answer(database, old), await answer(database, history));
      });
      assert.deepEqual(await outcomeOf(contract({ database, history, work })), ["migration.unsupported_change"]);
      assert.deepEqual(heard, ["migration.release_too_old", "fits"]);
      assert.deepEqual(
        given.map(({ workspaceId, ids }) => [workspaceId, ids]),
        [[acme, Array.from({ length: 50 }, (_, index) => idOf(index + 1))]],
      );
      const rows = await askServer(database, "SELECT DISTINCT place, version FROM ticket");
      assert.deepEqual(
        rows.map((row) => [row.place, Number(row.version)]),
        [["north", 2]],
      );
      // Only filling was done, so it starts again, makes one more, and the next run fills that one too.
      assert.deepEqual(await linesOf(database, last), []);
      assert.equal(await answer(database, old), "fits");
      await add("ticket", birch, 1);
      assert.deepEqual(await outcomeOf(contract({ database, history, work })), ["migration.unsupported_change"]);
      assert.deepEqual(given.at(-1)?.ids, [idOf(1)]);
      assert.equal(given.at(-1)?.workspaceId, birch);
      // Without `work` it does not begin.
      assert.deepEqual(await outcomeOf(contract({ database, history })), ["migration.unsupported_change"]);
    },
  );

  test(`${engine}: RFC 19 rule 39: a process that came in right before the beginning is seen after it`, async (t) => {
    const { database, history, last } = await expanded(t, engine, first, adding[0]);
    await age(database, day, last);
    const came = `INSERT INTO sys_process (id, migration, seen_at)
      VALUES ('${idOf(1)}', '${history.finished[0]?.migration.hash}', ${ago[engine](0)});`;
    const isBeginning = "NEW.part = 'contract' AND NEW.step = 'begin'";
    const trigger = "CREATE TRIGGER arrive AFTER INSERT ON sys_migration FOR EACH ROW";
    await askServer(
      database,
      ...(engine === "postgres"
        ? [
            `CREATE FUNCTION arrive() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${came} RETURN NEW; END $$`,
            `${trigger} WHEN (${isBeginning}) EXECUTE FUNCTION arrive()`,
          ]
        : [`${trigger} IF ${isBeginning} THEN ${came} END IF`]),
    );
    assert.deepEqual(await outcomeOf(contract({ database, history })), ["migration.still_in_use"]);
    assert.deepEqual(await linesOf(database, last), []);
    assert.equal(await answer(database, release(history, 1)), "fits");
  });
}
