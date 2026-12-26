// An app with one company gets many: the list, the keys for tokens and the accounts move to the control database.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { accountsOf as tablesOfAccounts, triesOf } from "../../src/accounts/accounts.ts";
import { type Database, type DatabaseOptions, type Engine, openDatabase } from "../../src/connect/connect.ts";
import type { History } from "../../src/plan/plan.ts";
import { usualWaits } from "../../src/run/carry-out.ts";
import { movedTables } from "../../src/run/control.ts";
import { announce, contractWithin, expandWithin, listFits } from "../../src/run/run.ts";
import { startSigns, usualSignLimits } from "../../src/run/signs.ts";
import { quoted } from "../../src/tables/tables.ts";
import { openDirectory } from "../../src/workspaces/workspaces.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { historyOf, letLeaseEnd, namesOf, outcomeOf } from "../support/history.ts";
import { proxyTo } from "../support/proxy.ts";
import { onlyIndex } from "../support/stopped-runs.ts";
import { acme, idOf } from "../support/tables.ts";
import { askServer } from "../support/tables-on-server.ts";

const waits = { ...usualWaits, silentMs: 100, pausesMs: Array.from({ length: 20 }, () => 100) };
const [at, later] = ["'2026-12-01 10:00:00.123'", "'2036-12-01 10:00:00.456'"];
const hash = (letter: string) => `sha256:${letter.repeat(64)}`;
/** More than two pages. */
const signIns = Array.from({ length: 1100 }, (_, index) => hash("a").slice(0, -4) + String(index).padStart(4, "0"));

/** As an app with one company leaves its database: a list, two keys of which one has ended, and accounts. */
const accountsOf = (engine: Engine) => [
  `INSERT INTO sys_directory (id, name, state, epoch, created_at) VALUES ('${acme}', 'default', 'active', 1, ${at})`,
  `INSERT INTO sys_workspace (workspace_id, state, epoch) VALUES ('${acme}', 'active', 1)`,
  `INSERT INTO sys_token_key (id, ${quoted(engine, "key")}, made_at, ends_at)
    VALUES ('${idOf(90)}', '${"k".repeat(43)}', '2026-01-01 00:00:00.001', '2026-02-01 00:00:00.002')`,
  `INSERT INTO sys_user (id, realm, address, made_at)
    VALUES ('${idOf(1)}', 'app', 'ana@example.com', ${at}), ('${idOf(2)}', 'app', 'kim@example.com', ${at})`,
  `INSERT INTO sys_user_password (user_id, hash) VALUES ('${idOf(1)}', 'old password')`,
  `INSERT INTO sys_sign_in (hash, user_id, made_at, ends_at)
    VALUES ${signIns.map((one) => `('${one}', '${idOf(1)}', ${at}, ${later})`).join(", ")}`,
  `INSERT INTO sys_link (realm, kind, address, hash, ends_at) VALUES ${["sign-up", "new-password"]
    .map((kind, index) => `('app', '${kind}', 'lee@example.com', '${hash(String(index))}', ${later})`)
    .join(", ")}`,
  `INSERT INTO sys_try (id, about, ends_at) VALUES ('${idOf(5)}', 'somebody', ${later})`,
];

/** Every row of every table that moves. */
async function rowsOf(options: DatabaseOptions): Promise<Record<string, unknown>> {
  const all: Record<string, unknown> = {};
  for (const { name, keys } of movedTables(options.engine)) {
    const primary = keys.find(({ kind }) => kind === "pk")?.columns.join(", ");
    all[name] = await askServer(options, `SELECT * FROM ${name} ORDER BY ${primary}`);
  }
  return all;
}
const nothing = (engine: Engine) => Object.fromEntries(movedTables(engine).map(({ name }) => [name, []]));
const homeOf = async (options: DatabaseOptions) =>
  (await askServer(options, "SELECT directory, shared, move FROM sys_directory_home"))[0];

async function appWithOne(t: TestContext, engine: Engine, left = accountsOf(engine)) {
  const closing: Database[] = [];
  // What is registered first runs first, and PostgreSQL drops no database that somebody uses.
  t.after(() => Promise.all(closing.map((database) => database.close(AbortSignal.timeout(2000)))));
  const [records, control] = [await emptyDatabase(t, engine), await emptyDatabase(t, engine)];
  const [first] = onlyIndex;
  assert.ok(first);
  const history = await historyOf(t, first);
  const one = (database = records) => outcomeOf(expandWithin({ database, history }, waits));
  const many = (database = records, controlName = control.name) =>
    outcomeOf(expandWithin({ database, controlName, history }, waits));
  const open = async (from = records) => {
    const database = await openDatabase({ ...from, max: 1 });
    closing.push(database);
    return database;
  };
  assert.deepEqual(await one(), namesOf(history));
  await askServer(records, ...left);
  return { records, control, history, one, many, open };
}
const codeOf = async (database: Database, control?: DatabaseOptions) => (await listFits(database, control))?.code;

for (const engine of engines) {
  test(`${engine}: (S) every row goes over as it was, once, and the app with one company does not go on beside it`, async (t) => {
    const { records, control, history, one, many, open } = await appWithOne(t, engine);
    const before = await rowsOf(records);
    // One that was killed long ago. It is watched, and then counts as gone.
    await askServer(records, `INSERT INTO sys_process (id, migration, seen_at) VALUES ('${idOf(7)}', '', ${at})`);
    const database = await open();
    assert.deepEqual([await codeOf(database), await codeOf(database, control)], [undefined, "migration.not_applied"]);
    const contracted = await contractWithin({ database: records, controlName: control.name, history }, waits);
    assert.deepEqual(contracted.ok ? [] : contracted.problems.map(({ code }) => code), ["migration.not_applied"]);
    assert.deepEqual(await rowsOf(records), before, "only expand moves");
    assert.deepEqual(await many(), []);
    assert.deepEqual(await rowsOf(control), before);
    assert.deepEqual(await rowsOf(records), nothing(engine));
    for (const options of [records, control]) {
      assert.deepEqual(await askServer(options, "SELECT id FROM sys_try"), []);
    }
    const home = { directory: control.name, shared: records.name, move: "done" };
    assert.deepEqual(await homeOf(control), home);
    assert.deepEqual(await many(), [], "a second time");
    // As after a new name for the control database, which only one of the servers can give it.
    for (const options of [records, control]) {
      await askServer(options, "UPDATE sys_directory_home SET directory = 'earlier'");
    }
    const renamed = await expandWithin({ database: records, controlName: control.name, history }, waits);
    assert.deepEqual(renamed, { ok: true, done: [], renamed: { before: "earlier", now: control.name } });
    const told: unknown[] = [];
    assert.equal(await listFits(database, control, (names) => told.push(names)), undefined);
    assert.deepEqual(told, [{ before: "earlier", now: control.name }]);
    for (const options of [records, control]) {
      await askServer(options, `UPDATE sys_directory_home SET directory = '${control.name}'`);
    }
    const stray = `INSERT INTO sys_user (id, realm, address, made_at) VALUES ('${idOf(9)}', 'app', 'by hand', ${at})`;
    await askServer(records, stray);
    assert.deepEqual(await many(), ["workspace.moved_before"], "no late server can have saved this");
    await askServer(records, "DELETE FROM sys_user");
    assert.deepEqual([await rowsOf(control), await homeOf(control)], [before, home]);

    assert.deepEqual(
      [await codeOf(database), await codeOf(database, control)],
      ["workspace.list_elsewhere", undefined],
    );
    assert.deepEqual(await one(), ["workspace.list_elsewhere"]);
    const empty = await emptyDatabase(t, engine);
    assert.deepEqual(await many(records, empty.name), ["workspace.list_elsewhere"], "a wrong control database");
    assert.deepEqual(await rowsOf(records), nothing(engine), "no new key");
    // The database with the records comes back from a backup of before the move.
    await askServer(records, ...["DELETE FROM sys_workspace", "DELETE FROM sys_directory_home"], ...accountsOf(engine));
    assert.deepEqual(
      [await many(), await codeOf(database, control)],
      [["workspace.moved_before"], "workspace.moved_before"],
    );
    assert.deepEqual(await rowsOf(control), before);
  });

  test(`${engine}: (S) after a stop at any statement the old rows count, also what was written since, and the next run ends it`, async (t) => {
    const { records, control, one, many, open } = await appWithOne(t, engine);
    const database = await open();
    const proxy = await proxyTo(t, records);
    // The first two take the control database, the next two copy, and with the last one the copy is saved.
    const stops = [
      ...[/INSERT INTO sys_directory_home/, /COMMIT(?!TED)/],
      ...[/INSERT INTO sys_user_password/, /UPDATE sys_directory_home/, /DELETE FROM sys_try/],
    ];
    for (const [index, stop] of stops.entries()) {
      const before = await rowsOf(records);
      proxy.plan({ at: stop, does: "cut" });
      await assert.rejects(many(proxy.options), { code: "database.unavailable" }, String(stop));
      proxy.plan(undefined);
      await askServer(records, letLeaseEnd);
      assert.deepEqual(await rowsOf(records), before, String(stop));
      assert.equal(await codeOf(database, control), "migration.not_applied");
      assert.deepEqual(await one(), [], "the app with one company goes on");
      // Somebody signs up and somebody changes a password before the next run.
      await askServer(
        records,
        `INSERT INTO sys_user (id, realm, address, made_at) VALUES ('${idOf(20 + index)}', 'app', 'new${index}', ${at})`,
        `UPDATE sys_user_password SET hash = 'password ${index}'`,
      );
    }
    const last = await rowsOf(records);
    // Now the old rows are gone, and only the word that all is done is missing.
    proxy.plan({ at: /WHERE NOT EXISTS \(SELECT 1 FROM sys_token_key/, does: "cut" });
    await assert.rejects(many(proxy.options), { code: "database.unavailable" });
    proxy.plan(undefined);
    await askServer(records, letLeaseEnd);
    assert.deepEqual([await rowsOf(records), (await homeOf(control))?.["move"]], [nothing(engine), "moving"]);
    assert.equal(await codeOf(database, control), "migration.not_applied");
    assert.deepEqual(await many(), []);
    assert.deepEqual([await rowsOf(control), await rowsOf(records)], [last, nothing(engine)]);
    assert.equal(await codeOf(database, control), undefined);
  });

  test(`${engine}: (S) it does not begin while the app runs, and whoever comes while it moves waits and finds the list gone`, async (t) => {
    const { records, control, history, many, open } = await appWithOne(t, engine);
    const before = await rowsOf(records);
    const now = engine === "postgres" ? "clock_timestamp()" : "UTC_TIMESTAMP(3)";
    await askServer(
      records,
      `INSERT INTO sys_process (id, migration, name, seen_at) VALUES ('${idOf(7)}', '', 'web-1', ${now})`,
    );
    const refused = await expandWithin({ database: records, controlName: control.name, history }, waits);
    assert.deepEqual(refused.ok ? [] : refused.problems.map(({ code, where }) => [code, where]), [
      ["migration.still_in_use", [{ place: "process web-1" }]],
    ]);
    assert.deepEqual(await rowsOf(records), before);
    // Now the table of the processes is empty, and so is that of the tries: nothing in them could be locked as a row.
    await askServer(records, "DELETE FROM sys_process", "DELETE FROM sys_try");

    const starting = await open();
    const proxy = await proxyTo(t, records);
    proxy.plan({ at: /INSERT INTO sys_user_password/, does: "hold" });
    const moving = many(proxy.options);
    while (proxy.kept() === 0) {
      await pause(20);
    }
    let ended = 0;
    const waiting = [
      announceLater(starting, history),
      askServer(records, "UPDATE sys_user_password SET hash = 'too late' WHERE hash <> ''"),
      askServer(
        records,
        `INSERT INTO sys_sign_in (hash, user_id, made_at, ends_at) VALUES ('${hash("f")}', '${idOf(1)}', ${at}, ${later})`,
      ),
      askServer(records, `INSERT INTO sys_try (id, about, ends_at) VALUES ('${idOf(6)}', 'somebody', ${later})`),
    ].map((work) => work.finally(() => (ended += 1)));
    const settled = Promise.allSettled(waiting);
    await pause(500);
    assert.equal(ended, 0, "somebody wrote while the rows were moved");
    proxy.plan(undefined);
    // It keeps back each later answer on this connection too.
    const letting = setInterval(proxy.letGo, 20);
    assert.deepEqual(await moving.finally(() => clearInterval(letting)), []);
    const [, , signedIn] = await settled;
    assert.equal(signedIn?.status, "rejected", "a sign-in of nobody");
    assert.equal(await codeOf(starting), "workspace.list_elsewhere");
    assert.deepEqual([await rowsOf(control), await rowsOf(records)], [before, nothing(engine)]);
  });

  test(`${engine}: (S) a control database with which a move only began is never taken for the one that has the list`, async (t) => {
    // Once it was only claimed, and once it has a whole copy, which is old by now.
    for (const stop of [/COMMIT(?!TED)/, /DELETE FROM sys_try/]) {
      const { records, control: begun, one, many, open } = await appWithOne(t, engine);
      const proxy = await proxyTo(t, records);
      proxy.plan({ at: stop, does: "cut" });
      await assert.rejects(many(proxy.options), { code: "database.unavailable" });
      proxy.plan(undefined);
      await askServer(records, letLeaseEnd);
      const [right, left] = [await emptyDatabase(t, engine), await rowsOf(begun)];
      assert.deepEqual(await many(records, right.name), []);
      // In the right one, somebody changes a password and somebody is signed out.
      await askServer(right, "UPDATE sys_user_password SET hash = 'newer'", "DELETE FROM sys_sign_in");
      const now = await rowsOf(right);

      assert.deepEqual(await many(), ["workspace.list_elsewhere"]);
      const database = await open();
      const refused = await listFits(database, begun);
      assert.equal(refused?.code, "workspace.list_elsewhere");
      assert.ok(refused.message.includes(right.name) && refused.fix.includes(begun.name), JSON.stringify(refused));
      assert.deepEqual(await one(), ["workspace.list_elsewhere"]);
      assert.deepEqual([await many(records, right.name), await codeOf(database, right)], [[], undefined]);
      assert.deepEqual([await rowsOf(begun), await rowsOf(right)], [left, now]);
      assert.deepEqual(await rowsOf(records), nothing(engine));
    }
    // And a new app beside a copy that was left there gets nothing of it, also no key.
    const { records, control, many } = await appWithOne(t, engine);
    const proxy = await proxyTo(t, records);
    proxy.plan({ at: /DELETE FROM sys_try/, does: "cut" });
    await assert.rejects(many(proxy.options), { code: "database.unavailable" });
    proxy.plan(undefined);
    const { sys_token_key: old } = await rowsOf(control);
    const all = movedTables(engine).map(({ name }) => `DELETE FROM ${name}`);
    await askServer(records, letLeaseEnd, ...all.toReversed(), "DELETE FROM sys_try", "DELETE FROM sys_workspace");
    assert.deepEqual(await many(), []);
    const { sys_token_key: keys, ...others } = await rowsOf(control);
    assert.deepEqual({ ...others, sys_token_key: [] }, nothing(engine));
    assert.ok(Array.isArray(keys) && keys.length === 1 && !JSON.stringify(old).includes(keys[0].id));
  });

  test(`${engine}: (S) of the same move started twice, the later one finds it done and asks for no backup`, async (t) => {
    const { records, control, many } = await appWithOne(t, engine);
    const before = await rowsOf(records);
    const proxy = await proxyTo(t, records);
    // It has seen the old rows, and is held up before it has the lease.
    proxy.plan({ at: /INSERT INTO sys_migration_lease/, does: "hold" });
    const second = many(proxy.options);
    while (proxy.kept() === 0) {
      await pause(20);
    }
    assert.deepEqual(await many(), []);
    proxy.plan(undefined);
    const letting = setInterval(proxy.letGo, 20);
    assert.deepEqual(await second.finally(() => clearInterval(letting)), []);
    assert.deepEqual([await rowsOf(control), await rowsOf(records)], [before, nothing(engine)]);

    // One that has lost its lease, right before it locks the old rows. Meanwhile another run moves them and stops before
    // its last word, and a link comes late. The copy is the only one now.
    const two = await appWithOne(t, engine);
    const [whole, slow, stopped] = [
      await rowsOf(two.records),
      await proxyTo(t, two.records),
      await proxyTo(t, two.records),
    ];
    slow.plan({ at: engine === "postgres" ? /LOCK TABLE sys_process/ : /FROM sys_process FORCE INDEX/, does: "delay" });
    const old = Promise.allSettled([two.many(slow.options)]);
    while (slow.kept() === 0) {
      await pause(20);
    }
    await askServer(two.records, letLeaseEnd);
    stopped.plan({ at: /WHERE NOT EXISTS \(SELECT 1 FROM sys_token_key/, does: "cut" });
    await assert.rejects(two.many(stopped.options), { code: "database.unavailable" });
    await askServer(
      two.records,
      `INSERT INTO sys_link (realm, kind, address, hash, ends_at) VALUES ('app', 'sign-up', 'late', '${hash("e")}', ${later})`,
    );
    slow.plan(undefined);
    const going = setInterval(slow.letGo, 20);
    await old.finally(() => clearInterval(going));
    assert.deepEqual(await rowsOf(two.control), whole);
    await askServer(two.records, letLeaseEnd);
    assert.deepEqual([await two.many(), await rowsOf(two.control)], [[], whole]);
  });

  test(`${engine}: (S) what a server that was frozen during the move sends afterwards means nothing, and stops no later run`, async (t) => {
    /** Holds back this statement, moves the list meanwhile, and lets it go. */
    const late = async (at: RegExp, send: (from: DatabaseOptions) => Promise<unknown>, left = accountsOf(engine)) => {
      const app = await appWithOne(t, engine, left);
      const proxy = await proxyTo(t, app.records);
      proxy.plan({ at, does: "delay" });
      const sent = Promise.allSettled([send(proxy.options)]);
      while (proxy.kept() === 0) {
        await pause(20);
      }
      await askServer(app.records, letLeaseEnd);
      assert.deepEqual(await app.many(), [], String(at));
      const moved = await rowsOf(app.control);
      proxy.plan(undefined);
      const letting = setInterval(proxy.letGo, 20);
      const [outcome] = await sent.finally(() => clearInterval(letting));
      const database = await app.open();
      assert.deepEqual([await codeOf(database, app.control), await app.many()], [undefined, []], String(at));
      assert.deepEqual([await rowsOf(app.control), await rowsOf(app.records)], [moved, nothing(engine)], String(at));
      assert.deepEqual(await askServer(app.records, "SELECT id FROM sys_try"), []);
      return outcome;
    };
    const opened = async (from: DatabaseOptions, work: (database: Database) => Promise<unknown>) => {
      const database = await openDatabase({ ...from, max: 1 });
      return work(database).finally(() => database.close(AbortSignal.timeout(2000)));
    };
    const link = { kind: "sign-up", address: "eve@example.com" } as const;
    await late(/INSERT INTO sys_link/, (from) =>
      opened(from, (one) => tablesOfAccounts(one).putLink(link, "s".repeat(43))),
    );
    await late(/INSERT INTO sys_try/, (from) => opened(from, (one) => triesOf(one).addTry("somebody", 60)));
    const signIn = await late(/INSERT INTO sys_sign_in/, (from) =>
      opened(from, (one) => tablesOfAccounts(one).addSignIn(idOf(1), "s".repeat(43))),
    );
    assert.equal(signIn?.status, "rejected", "its user is gone");
    // Two that do not ask the signs of life: a run with one company that makes the first key, and the first start.
    const history = (await appWithOne(t, engine)).history;
    await late(/INSERT INTO sys_token_key/, async (database) => outcomeOf(expandWithin({ database, history }, waits)));
    const only = await late(
      /INSERT INTO sys_directory \(/,
      async (from) => {
        const directory = await openDirectory({ ...from, max: 1 });
        return directory.addOnly({ id: acme, name: "default" }).finally(directory.close);
      },
      [],
    );
    assert.deepEqual(only, { status: "fulfilled", value: "elsewhere" });
  });

  test(`${engine}: (S) whoever signs out on a server that stood still during the move hears that it did not work`, async (t) => {
    const { records, control, history, many, open } = await appWithOne(t, engine);
    const proxy = await proxyTo(t, records);
    const database = await open(proxy.options);
    const [accounts, secret, processId] = [tablesOfAccounts(database), "s".repeat(43), idOf(7)];
    await accounts.addSignIn(idOf(1), secret);
    await announce(database, history, processId);
    const signs = startSigns(
      database,
      { history, processId, onFailure: () => {} },
      { ...usualSignLimits, silentMs: 300 },
    );
    t.after(() => signs.stop());
    const problems: string[] = [];
    signs.checkRelease(({ code }) => problems.push(code));
    // It has looked whether it may go on already, and the statement itself is held back.
    proxy.plan({ at: /DELETE FROM sys_sign_in/, does: "delay" });
    const signingOut = Promise.allSettled([accounts.removeSignIn(secret)]);
    while (proxy.kept() === 0) {
      await pause(20);
    }
    await askServer(records, letLeaseEnd, `UPDATE sys_process SET seen_at = ${at}`);
    assert.deepEqual(await many(), []);
    await pause(400);
    proxy.plan(undefined);
    const letting = setInterval(proxy.letGo, 20);
    const [outcome] = await signingOut.finally(() => clearInterval(letting));
    assert.equal(outcome?.status === "rejected" && outcome.reason.code, "database.unavailable");
    assert.deepEqual(problems, ["workspace.list_elsewhere"]);
    // It goes on there, and the same secret ends it.
    const moved = tablesOfAccounts(await open(control));
    assert.equal((await moved.findSignIn(secret))?.user, idOf(1));
    await moved.removeSignIn(secret);
    assert.equal(await moved.findSignIn(secret), undefined);
  });

  test(`${engine}: (S) somebody who signs up while the move begins is there afterwards, in the control database`, async (t) => {
    const { records, control, many, open } = await appWithOne(t, engine);
    const proxy = await proxyTo(t, records);
    const accounts = tablesOfAccounts(await open(proxy.options));
    await accounts.putLink({ kind: "sign-up", address: "eve@example.com" }, "s".repeat(43));
    proxy.plan({ at: /INSERT INTO sys_user /, does: "delay" });
    const signingUp = accounts.transaction(async (rows) => {
      await rows.useLink("s".repeat(43));
      return rows.addUser("eve@example.com");
    });
    while (proxy.kept() === 0) {
      await pause(20);
    }
    let hasMoved = false;
    const moving = many().finally(() => {
      hasMoved = true;
    });
    await pause(500);
    assert.equal(hasMoved, false, "it did not wait for the link that is being used");
    proxy.plan(undefined);
    const letting = setInterval(proxy.letGo, 20);
    const eve = await signingUp.finally(() => clearInterval(letting));
    assert.deepEqual(await moving, []);
    const found = await askServer(control, "SELECT id FROM sys_user WHERE address = 'eve@example.com'");
    assert.deepEqual(found, [{ id: eve }]);
  });

  test(`${engine}: (S) an app that comes while another one takes the control database changes nothing there, and keeps its own rows`, async (t) => {
    const desk = await appWithOne(t, engine);
    const [shop, fresh] = [await appWithOne(t, engine), await emptyDatabase(t, engine)];
    const before = await rowsOf(shop.records);
    const accounts = await rowsOf(desk.records);
    // One that has rows to move, and one that has many companies from its first day. Each time, another app is faster.
    for (const [late, faster] of [
      [shop.records, desk.records],
      [fresh, await emptyDatabase(t, engine)],
    ] as const) {
      const control = await emptyDatabase(t, engine);
      const proxy = await proxyTo(t, late);
      // It has looked at the control database, which belongs to nobody yet, and is held up before it writes.
      proxy.plan({ at: /INSERT INTO sys_migration_lease/, does: "hold" });
      const outcome = shop.many(proxy.options, control.name);
      while (proxy.kept() === 0) {
        await pause(20);
      }
      await desk.many(faster, control.name);
      const [rows, home] = [await rowsOf(control), await homeOf(control)];
      assert.deepEqual(home, { directory: control.name, shared: faster.name, move: "done" });
      proxy.plan(undefined);
      const letting = setInterval(proxy.letGo, 20);
      assert.deepEqual(await outcome.finally(() => clearInterval(letting)), ["workspace.other_app"]);
      assert.deepEqual([await rowsOf(control), await homeOf(control)], [rows, home]);
      if (faster === desk.records) {
        assert.deepEqual(rows, accounts);
      }
    }
    assert.deepEqual(await rowsOf(shop.records), before);
  });

  test(`${engine}: (S) a control database of somebody else is refused, and one from the beginning has a list and one key`, async (t) => {
    const { records, control, history, many } = await appWithOne(t, engine);
    const before = await rowsOf(records);
    const other = await emptyDatabase(t, engine);
    await askServer(other, "CREATE TABLE invoice (id int)");
    assert.deepEqual(await many(records, other.name), ["migration.unknown_table"]);
    await assert.rejects(many(records, `${other.name}_x`), { name: "DatabaseError" });
    assert.deepEqual(await many(records, records.name), ["migration.unknown_table"], "the same database twice");
    assert.deepEqual(await rowsOf(records), before);

    const fresh = await emptyDatabase(t, engine);
    const names = history.finished.map(({ name }) => name);
    assert.deepEqual(await many(fresh), names);
    const { sys_token_key: keys, ...others } = await rowsOf(control);
    assert.equal(Array.isArray(keys) && keys.length, 1);
    assert.deepEqual({ ...others, sys_token_key: [] }, nothing(engine));
    assert.deepEqual(await rowsOf(fresh), nothing(engine), "no key beside the records");
    assert.deepEqual(await homeOf(control), { directory: control.name, shared: fresh.name, move: "done" });
    // The first app names the control database of the second one.
    assert.deepEqual(await many(), ["workspace.other_app"]);
    assert.deepEqual(await rowsOf(records), before);
  });
}

/** What a process of the app does first when it starts. */
const announceLater = async (database: Database, history: History) => {
  for (;;) {
    try {
      return await announce(database, history, idOf(8), { release: "1", role: "web", name: "web-2" });
    } catch {
      await pause(50); // It waits 3 seconds at most, and then tries again.
    }
  }
};
