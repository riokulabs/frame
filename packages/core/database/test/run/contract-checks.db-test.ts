// RFC 19 rules 42 to 46 and 50: contracting begins only when nobody needs any more what was there before.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Field } from "@unpublished/schema";
import { type Database, type DatabaseOptions, type Engine, openDatabase } from "../../src/connect/connect.ts";
import type { History } from "../../src/plan/plan.ts";
import { usualWaits } from "../../src/run/carry-out.ts";
import { announce, contract, contractWithin, expand, fits, withdraw } from "../../src/run/run.ts";
import { app } from "../fixtures/helpdesk-model.ts";
import { realCollection } from "../fixtures/real-model.ts";
import { engines } from "../support/empty-database.ts";
import { fillingIn } from "../support/filling.ts";
import { forged, journalOn, letLeaseEnd, namesOf, outcomeOf, type Plan, start } from "../support/history.ts";
import { recordsOf } from "../support/records.ts";
import { secret } from "../support/stopped-runs.ts";
import { acme, birch, idOf } from "../support/tables.ts";
import { askServer, tablesOnServer } from "../support/tables-on-server.ts";

const text = (name: string, unique = false): Field => ({
  ...{ ...app(`fld_${name}`), name, type: "string", max: 100, required: false, unique },
});
const plan = (...fields: Field[]): Plan => [[realCollection(app("col_ticket"), "ticket", fields)], {}];
const first = plan(text("code"));
/** The code becomes unique, and each ticket gets a place. A column has no default for a text, so the older release leaves it empty. */
const stricter: Plan = [
  ...[plan(text("code", true), { ...text("place"), required: true } as Field)[0], {}],
  { fill: [{ collection: app("col_ticket"), field: app("fld_place"), value: "north" }] },
] as const;
/** Two that only add, so that nothing is left to do. */
const adding = [plan(text("code"), text("memo")), plan(text("code"), text("memo"), text("place"))] as const;
const removing: Plan = [
  ...[plan()[0], {}],
  { confirm: [{ collection: app("col_ticket"), field: app("fld_code"), change: "remove" }] },
] as const;
const columns = { fld_place: "place" };

const ago = {
  postgres: (seconds: number) => `clock_timestamp() - interval '${seconds} seconds'`,
  mariadb: (seconds: number) => `UTC_TIMESTAMP(3) - INTERVAL ${seconds} SECOND`,
};
const day = 24 * 3600;
/** As if the newest migration, or the one of this name, was expanded to the end so long ago. It began long before. */
const age = (database: DatabaseOptions, seconds: number, name: string) =>
  askServer(
    database,
    `UPDATE sys_migration SET started_at = ${ago[database.engine](9 * day)},
      finished_at = ${ago[database.engine](9 * day)} WHERE part = 'expand' AND name = '${name}'`,
    `UPDATE sys_migration SET finished_at = ${ago[database.engine](seconds)}
      WHERE part = 'expand' AND step = 'end' AND name = '${name}'`,
  );

/** Of a release that has only the first files. */
const release = ({ finished }: History, count: number): History => ({ finished: finished.slice(0, count) });
async function as<T>(options: DatabaseOptions, work: (database: Database) => Promise<T>): Promise<T> {
  const database = await openDatabase(options);
  return work(database).finally(() => database.close());
}
const answer = (options: DatabaseOptions, history: History) =>
  as(options, async (database) => (await fits(database, history))?.code ?? "fits");
const everything = async (database: DatabaseOptions) => ({
  ...{ tables: await tablesOnServer(database), journal: await journalOn(database) },
  tickets: await recordsOf(database).all("ticket"),
});
async function expanded(t: Parameters<typeof start>[0], engine: Engine, ...plans: readonly Plan[]) {
  const [one = first, ...later] = plans;
  const begun = await start(t, engine, one, ...later);
  const { database, history } = begun;
  const filling = fillingIn(database, columns);
  assert.deepEqual(await outcomeOf(expand({ database, history, work: filling.work })), namesOf(history).slice(1));
  const names = namesOf(history);
  return { ...begun, filling, names, last: names.at(-1) ?? "" };
}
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
  test(`${engine}: RFC 19 rules 43 to 45: each check in its order, and what fails leaves everything as it was`, async (t) => {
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
  });

  test(`${engine}: a silent process may still live, so it counts as gone only after it was watched`, async (t) => {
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

  test(`${engine}: RFC 19 rules 42, 44 and 50: of two migrations only the older one can go`, async (t) => {
    const { database, history, names } = await expanded(t, engine, first, ...adding);
    const [, older = "", newer = ""] = names;
    // Half a minute is left, by the clock of the database and not by that of this computer.
    await age(database, day - 30, older);
    await age(database, day - 30, newer);
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 9 * day * 1000 });
    assert.deepEqual(await outcomeOf(contract({ database, history })), ["migration.too_early"]);
    await age(database, day, older);
    // A process of the release in between needs only what the newer one changes.
    await as(database, (one) => announce(one, release(history, 2), idOf(1)));
    const outcome = await contract({ database, history });
    assert.ok(outcome.ok);
    assert.deepEqual([outcome.done, outcome.stopped?.code], [[older], "migration.still_in_use"]);
    assert.deepEqual(await linesOf(database, older), ["begin", "end", "find-records"]);
    assert.deepEqual(await linesOf(database, newer), []);
    const answers = [1, 2, 3].map((count) => answer(database, release(history, count)));
    assert.deepEqual(await Promise.all(answers), ["migration.release_too_old", "fits", "fits"]);

    await as(database, (one) => withdraw(one, idOf(1)));
    await age(database, day, newer);
    assert.deepEqual(await contract({ database, history }), { ok: true, done: [newer] });
    assert.deepEqual(await contract({ database, history }), { ok: true, done: [] });
  });

  test(`${engine}: (S) RFC 19 rule 43: a release that is in no file counts as one that needs the old`, async (t) => {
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

  test(`${engine}: RFC 19 rules 3, 39 and 45: what the older release made is filled first, and it can go on`, async (t) => {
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
  });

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

  test(`${engine}: (S) RFC 19 rules 18 and 45: a run that lost its lease while filling holds the older release up no longer than the lease`, async (t) => {
    const { database, history, add, last } = await expanded(t, engine, first, stricter);
    await age(database, day, last);
    await add("ticket", acme, 1);
    await add("ticket", birch, 1);
    const lost = fillingIn(database, columns, () =>
      askServer(database, "UPDATE sys_migration_lease SET holder = holder + 1").then(() => {}),
    );
    const old = release(history, 1);
    assert.deepEqual(await outcomeOf(contract({ database, history, work: lost.work })), ["migration.lost_lease"]);
    assert.equal(lost.given.length, 1);
    assert.deepEqual(await linesOf(database, last), ["begin", "fill ticket.place"]);
    assert.equal(await answer(database, old), "migration.release_too_old");
    await askServer(database, letLeaseEnd);
    assert.equal(await answer(database, old), "fits");
    // As if its filling had come to an end. The older release went on since then, so that does not count.
    await askServer(database, `UPDATE sys_migration SET finished_at = ${ago[engine](0)} WHERE part = 'contract'`);
    const { work, given } = fillingIn(database, columns);
    assert.deepEqual(await outcomeOf(contract({ database, history, work })), ["migration.unsupported_change"]);
    assert.deepEqual(
      given.map(({ workspaceId }) => workspaceId),
      [birch],
    );
    assert.deepEqual(await linesOf(database, last), []);
  });

  test(`${engine}: RFC 19 rule 46: after the first rule that was made binding, the beginning stays`, async (t) => {
    const { database, history, last, filling } = await expanded(t, engine, first, stricter);
    await age(database, day, last);
    const line = (step: string, end: string) =>
      `INSERT INTO sys_migration (migration, part, step, name, started_at, finished_at) VALUES
        ('${history.finished[1]?.migration.hash}', 'contract', '${step}', '${last}', ${ago[engine](0)}, ${end})`;
    // It may have been done, so one that only began counts too.
    await askServer(database, line("begin", ago[engine](0)), line("require ticket.place", "NULL"));
    const old = release(history, 1);
    assert.equal(await answer(database, old), "migration.release_too_old");
    assert.deepEqual(await outcomeOf(contract({ database, history, work: filling.work })), [
      "migration.unsupported_change",
    ]);
    assert.equal(await answer(database, old), "migration.release_too_old");
    assert.ok((await linesOf(database, last)).includes("begin"));
  });

  test(`${engine}: (S) RFC 19 rules 27 and 57: a journal of another app, a changed file or a loss without a yes stop it before its first step`, async (t) => {
    const { database, history, add, last } = await expanded(t, engine, first, removing);
    await add("ticket", acme, 1, { code: "kept" });
    await age(database, day, last);
    const before = await everything(database);
    const other = await start(t, engine, plan(text("subject")));
    const withoutYes = forged(history, (content) => content.replace(/,?"confirmed":true/, ""));
    for (const [given, code] of [
      [other.history, "migration.changed"],
      [withoutYes, "migration.confirm_loss"],
      // Nothing in the file says that the removal costs nothing: it is not believed.
      [forged(history, (content) => content.replace('"expand","contract"', '"expand"')), undefined],
    ] as const) {
      const problem = await refused({ database, history: given });
      assert.ok(code === undefined || problem.code === code, problem.code);
      assert.deepEqual(await everything(database), before);
    }
    assert.deepEqual(await outcomeOf(contract({ database, history })), ["migration.unsupported_change"]);
    assert.deepEqual(await everything(database), before);
  });
}
