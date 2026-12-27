// What others do while an app moves to the control database: other apps, its own processes, and whoever signs in or out.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { accountsOf as tablesOfAccounts } from "../../src/accounts/accounts.ts";
import { engines } from "../support/empty-database.ts";
import { appWithOne } from "../support/moving.ts";
import { proxyTo } from "../support/proxy.ts";
import { askServer } from "../support/tables-on-server.ts";

for (const engine of engines) {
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
}
