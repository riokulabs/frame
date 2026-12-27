// An app with one company gets many: the list, the keys for tokens and the accounts move to the control database.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import type { Database } from "../../src/connect/connect.ts";
import type { History } from "../../src/plan/plan.ts";
import { announce, contractWithin, expandWithin, listFits } from "../../src/run/run.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { letLeaseEnd } from "../support/history.ts";
import { accountsOf, appWithOne, at, codeOf, homeOf, nothing, rowsOf, waits } from "../support/moving.ts";
import { proxyTo } from "../support/proxy.ts";
import { idOf } from "../support/tables.ts";
import { askServer } from "../support/tables-on-server.ts";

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
}

