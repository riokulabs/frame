// What `contract` would do, shown without doing it (RFC 26 rule 31): what is open, what stands in its way, and nothing is changed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type DatabaseOptions, poolOf } from "../../src/connect/connect.ts";
import type { History } from "../../src/plan/plan.ts";
import { lookAtContract } from "../../src/run/contract-look.ts";
import { takeLease } from "../../src/run/lease.ts";
import { announce, contract, withdraw } from "../../src/run/run.ts";
import {
  adding,
  age,
  ago,
  as,
  day,
  everything,
  expanded,
  first,
  release,
  removing,
  stricter,
} from "../support/contracting.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { outcomeOf } from "../support/history.ts";
import { cleaning, proxyTo } from "../support/proxy.ts";
import { secret } from "../support/stopped-runs.ts";
import { acme, birch, idOf } from "../support/tables.ts";
import { askServer, tablesOnServer } from "../support/tables-on-server.ts";

async function look(database: DatabaseOptions, history: History) {
  const looked = await lookAtContract({ database, history });
  assert.ok(looked.ok, JSON.stringify(looked));
  return looked;
}

for (const engine of engines) {
  test(`${engine}: (S) it says what becomes binding, what is filled, and the first thing in its way, and leaves all as it was`, async (t) => {
    const { database, history, add, change, last } = await expanded(t, engine, first, stricter);
    // Three without a place, which filling repairs, and two of them with the same code.
    for (const [number, code] of [
      [1, secret],
      [2, secret],
      [3, "b"],
    ] as const) {
      await add("ticket", acme, number, { code });
    }
    await add("ticket", birch, 1, { code: secret, place: "north" });
    await as(database, (one) => announce(one, release(history, 1), idOf(1)));
    const state = async () => ({
      ...(await everything(database)),
      ...{ lease: await askServer(database, "SELECT holder, expires_at FROM sys_migration_lease") },
      processes: await askServer(database, "SELECT id, seen_at FROM sys_process"),
    });
    const before = await state();
    const seen = async () => (await look(database, history)).open.map(({ stopped, ...one }) => [stopped?.code, one]);
    const shown = {
      ...{ name: last, isBegun: false, removes: [] },
      binds: [
        { column: "ticket.place", rule: "required" },
        { column: "ticket.code", rule: "unique" },
      ],
      fills: [{ column: "ticket.place", records: 3 }],
    };
    assert.deepEqual(await seen(), [["migration.still_in_use", shown]]);
    assert.deepEqual(await state(), before);

    await as(database, (one) => withdraw(one, idOf(1)));
    assert.deepEqual(await seen(), [["migration.too_early", shown]]);
    await age(database, day, last);
    const { open } = await look(database, history);
    assert.equal(open[0]?.stopped?.code, "migration.records_left");
    // The two that repeat a code count, and those that filling repairs do not.
    assert.match(open[0]?.stopped?.message ?? "", /: ticket\.code has the value of another record \(2\)\.$/u);
    assert.doesNotMatch(JSON.stringify(open), new RegExp(secret, "u"));
    await change("ticket", acme, 2, { code: "c" });
    assert.deepEqual(await seen(), [["migration.unsupported_change", shown]]);
    // One that only checked and was killed can still be taken back. Not after a rule was made binding: then it goes on.
    const line = (step: string) =>
      `INSERT INTO sys_migration (migration, part, step, name, started_at) VALUES
        ('${history.finished[1]?.migration.hash}', 'contract', '${step}', '${last}', ${ago[engine](0)})`;
    await askServer(database, line("begin"));
    assert.equal((await look(database, history)).open[0]?.isBegun, false);
    await askServer(database, line("require ticket.place"));
    assert.equal((await look(database, history)).open[0]?.isBegun, true);
  });

  test(`${engine}: it names what is removed, says when another run is at work, and has nothing to say once all is done`, async (t) => {
    const removal = await expanded(t, engine, first, removing);
    await age(removal.database, day, removal.last);
    const [gone] = (await look(removal.database, removal.history)).open;
    assert.deepEqual([gone?.removes, gone?.stopped?.code], [["ticket.code"], "migration.unsupported_change"]);

    const { database, history, names } = await expanded(t, engine, first, ...adding);
    const [, older = "", newer = ""] = names;
    await age(database, day, older);
    const both = (await look(database, history)).open.map(({ name, stopped }) => [name, stopped?.code]);
    assert.deepEqual(both, [
      [older, undefined],
      [newer, "migration.too_early"],
    ]);
    await as(database, async (one) => {
      const lease = await takeLease(poolOf(one), engine);
      assert.equal((await look(database, history)).isRunning, true);
      await lease.giveBack();
    });
    await age(database, day, newer);
    assert.deepEqual(await outcomeOf(contract({ database, history })), [older, newer]);
    assert.deepEqual(await look(database, history), { ok: true, open: [], isRunning: false });
  });

  test(`${engine}: (S) each question stands in a transaction that only reads, and no setting outside of it, so nothing stays behind on a shared connection`, async (t) => {
    const { database, history } = await expanded(t, engine, first, stricter);
    const proxy = await proxyTo(t, database);
    assert.equal((await look(proxy.options, history)).open.length, 1);
    const [begin, inside] = {
      postgres: ["BEGIN READ ONLY", /BEGIN READ ONLY[\s\S]*?ROLLBACK/gu] as const,
      mariadb: ["START TRANSACTION READ ONLY", /START TRANSACTION READ ONLY[\s\S]*?ROLLBACK/gu] as const,
    }[engine];
    const said = proxy.said();
    assert.ok(said.split(begin).length > 2, "one for each part of the look");
    const outside = said.replace(inside, "").replaceAll(cleaning, "");
    assert.doesNotMatch(outside, /sys_|ticket|information_schema|pg_class/u);
    if (engine === "postgres") {
      assert.doesNotMatch(outside, /SET (?!client_encoding)/u, outside);
    }
  });

  test(`${engine}: (S) a database without a migration of the app, and one of another app, are refused and stay as they are`, async (t) => {
    const empty = await emptyDatabase(t, engine);
    const { history } = await expanded(t, engine, first, adding[0]);
    const other = await expanded(t, engine, adding[1]);
    for (const [database, code] of [
      [empty, "migration.not_applied"],
      [other.database, "migration.changed"],
    ] as const) {
      const looked = await lookAtContract({ database, history });
      assert.deepEqual(looked.ok ? [] : looked.problems.map((problem) => problem.code), [code]);
    }
    assert.deepEqual(await tablesOnServer(empty), await tablesOnServer(await emptyDatabase(t, engine)));
  });
}
