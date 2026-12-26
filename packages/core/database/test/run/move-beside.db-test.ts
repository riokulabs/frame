// What others do while an app moves to the control database: other apps, its own processes, and whoever signs in or out.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { accountsOf as tablesOfAccounts, triesOf } from "../../src/accounts/accounts.ts";
import { type Database, type DatabaseOptions, openDatabase } from "../../src/connect/connect.ts";
import { announce, expandWithin } from "../../src/run/run.ts";
import { startSigns, usualSignLimits } from "../../src/run/signs.ts";
import { openDirectory } from "../../src/workspaces/workspaces.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { letLeaseEnd, outcomeOf } from "../support/history.ts";
import { accountsOf, appWithOne, at, codeOf, homeOf, nothing, rowsOf, waits } from "../support/moving.ts";
import { proxyTo } from "../support/proxy.ts";
import { times } from "../support/schedules.ts";
import { acme, idOf } from "../support/tables.ts";
import { askServer } from "../support/tables-on-server.ts";

for (const engine of engines) {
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
        return directory.addOnly({ id: acme, name: "default" }, times).finally(directory.close);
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
      // It has looked at the control database twice, which belongs to nobody yet, and is held up before it writes there. So only
      // the look inside its own transaction can refuse it.
      proxy.plan({ at: /FROM sys_process/, does: "hold" });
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

  test(`${engine}: (S) a process that starts between the first look and the move stops it, and no row has moved`, async (t) => {
    const { records, control, history, many } = await appWithOne(t, engine);
    const before = await rowsOf(records);
    const now = engine === "postgres" ? "clock_timestamp()" : "UTC_TIMESTAMP(3)";
    // The second one said nothing for long, but nobody has watched it: after an outage it could still live.
    for (const seen of [now, at]) {
      const proxy = await proxyTo(t, records);
      // Right before it locks the old rows.
      proxy.plan({
        at: engine === "postgres" ? /LOCK TABLE sys_process/ : /FROM sys_process FORCE INDEX/,
        does: "delay",
      });
      const moving = expandWithin({ database: proxy.options, controlName: control.name, history }, waits);
      while (proxy.kept() === 0) {
        await pause(20);
      }
      await askServer(
        records,
        `INSERT INTO sys_process (id, migration, name, seen_at) VALUES ('${idOf(7)}', '', 'web-1', ${seen})`,
      );
      proxy.plan(undefined);
      const letting = setInterval(proxy.letGo, 20);
      const refused = await moving.finally(() => clearInterval(letting));
      assert.deepEqual(refused.ok ? [] : refused.problems.map(({ code, where }) => [code, where]), [
        ["migration.still_in_use", [{ place: "process web-1" }]],
      ]);
      assert.deepEqual([await rowsOf(records), await rowsOf(control)], [before, nothing(engine)]);
      assert.equal((await homeOf(control))?.["move"], "moving");
      await askServer(records, "DELETE FROM sys_process");
    }
    assert.deepEqual(await many(), []);
    assert.deepEqual([await rowsOf(control), await rowsOf(records)], [before, nothing(engine)]);
  });
}
