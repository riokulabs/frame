// A server that was away, as after a restart. An app that never comes back from it has to be started again by a person.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { openDatabase } from "../../src/connect/connect.ts";
import type { Session } from "../../src/transaction/session.ts";
import { emptyDatabase, engines } from "../support/empty-database.ts";
import { proxyTo } from "../support/proxy.ts";
import { askServer } from "../support/tables-on-server.ts";

const acme = "019b0000-0000-7000-8000-00000000000a";
const greetings = /server_version_num|SELECT VERSION/;
const read = async ({ build, rows }: Session) =>
  rows(build.selectFrom("ticket").select("id").where("workspace_id", "=", acme), { id: "integer" });

for (const engine of engines) {
  test(`${engine}: after a server was away, everybody gets answers again without a new start`, async (t) => {
    const real = await emptyDatabase(t, engine);
    await askServer(real, "CREATE TABLE ticket (workspace_id uuid, id bigint PRIMARY KEY)");
    const proxy = await proxyTo(t, real);
    const database = await openDatabase({ ...proxy.options, max: 2 });
    try {
      const askBoth = () => Promise.all([database.read(acme, read), database.read(acme, read)]);
      assert.deepEqual(await askBoth(), [[], []]);
      proxy.plan({ at: greetings, does: "cut" });
      proxy.cut();
      await assert.rejects(askBoth(), { code: "database.unavailable" });
      proxy.plan(undefined);
      const end = Date.now() + 15_000;
      while (
        !(await askBoth().then(
          () => true,
          () => false,
        ))
      ) {
        assert.ok(Date.now() < end, "it does not come back");
        await pause(100);
      }
    } finally {
      await database.close(AbortSignal.timeout(2000));
    }
  });
}
