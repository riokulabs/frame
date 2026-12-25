// RFC 16 rules 5, 6 and 51 with a real server, behind something that breaks or hangs.
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { type DatabaseOptions, type Engine, openDatabase } from "../../src/connect/connect.ts";
import type { Session } from "../../src/transaction/session.ts";
import { connectionsTo, emptyDatabase, engines } from "../support/empty-database.ts";
import { proxyTo } from "../support/proxy.ts";
import { askServer } from "../support/tables-on-server.ts";

const acme = "019b0000-0000-7000-8000-00000000000a";
const starts = { postgres: /BEGIN/, mariadb: /START TRANSACTION/ };
/** What each new connection is asked, and what each transaction starts with when it has a limit of its own. */
const greetings = /server_version_num|SELECT VERSION/;
const beginnings = /server_version_num|SELECT VERSION|BEGIN|max_statement_time/;
const unavailable = { name: "DatabaseError", code: "database.unavailable" };
const busy = { name: "DatabaseError", code: "database.busy" };

async function desk(t: TestContext, engine: Engine, more: Partial<DatabaseOptions> = {}) {
  const real = await emptyDatabase(t, engine);
  await askServer(real, "CREATE TABLE ticket (workspace_id uuid, id bigint PRIMARY KEY)");
  const proxy = await proxyTo(t, real);
  const db = await openDatabase({ ...proxy.options, max: 2, ...more });
  return { real, proxy, db, [Symbol.asyncDispose]: () => db.close(AbortSignal.timeout(2000)) };
}
const read = async ({ build, rows }: Session) =>
  rows(build.selectFrom("ticket").select("id").where("workspace_id", "=", acme), { id: "integer" });

for (const engine of engines) {
  const options = { concurrency: true };
  // These wait for real limits, so they run side by side.
  test(`${engine}: a pool that is full, and a server that is away`, options, async (t) => {
    await Promise.all([
      t.test("RFC 16 rule 5: full, with a server that works", async (s) => {
        await using desktop = await desk(s, engine);
        const { db, real } = desktop;
        const end = Promise.withResolvers<void>();
        const held = [1, 2].map(() => db.read(acme, () => end.promise));
        const began = performance.now();
        await Promise.all(Array.from({ length: 200 }, () => assert.rejects(db.read(acme, read), busy)));
        const ms = performance.now() - began;
        assert.ok(ms > 1900 && ms < 4000, `${ms} ms`);
        await pause(100);
        assert.equal(await connectionsTo(real), 3, "that of the question stays open");
        end.resolve();
        await Promise.all(held);
        assert.deepEqual(await db.read(acme, read), []);
      }),
      t.test("RFC 16 rule 5: 200 calls to a server that hangs from the middle on", async (s) => {
        await using desktop = await desk(s, engine);
        const { db, proxy } = desktop;
        await Promise.all([db.read(acme, read), db.read(acme, read)]);
        proxy.plan({ at: beginnings, does: "hold" });
        const calls = Array.from({ length: 200 }, () =>
          assert.rejects(db.read(acme, read, { statementMs: 1500 }), unavailable),
        );
        await Promise.all(calls);
        // What hung was broken off, so the pool is whole again.
        proxy.plan(undefined);
        assert.deepEqual(await Promise.all([db.read(acme, read), db.read(acme, read)]), [[], []]);
      }),
      t.test("RFC 11 rule 49: what a request makes the pool open does not belong to this request", async (s) => {
        await using desktop = await desk(s, engine);
        const request = new AsyncLocalStorage<string>();
        const openedIn: unknown[] = [];
        const hear = () => openedIn.push(request.getStore());
        subscribe("net.client.socket", hear);
        s.after(() => unsubscribe("net.client.socket", hear));
        const begun = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
        const both = Promise.all(begun.map(({ promise }) => promise));
        // Neither ends before the other has begun, so the pool needs a second connection.
        const calls = begun.map(({ resolve }) => () => {
          const work = () => {
            resolve();
            return both;
          };
          return desktop.db.read(acme, work);
        });
        await request.run("request", () => Promise.all(calls.map((call) => call())));
        assert.ok(openedIn.length > 0);
        assert.ok(openedIn.every((store) => store === undefined));
      }),
      t.test("RFC 16 rule 6: nobody notices a server that was restarted", async (s) => {
        const reports: unknown[] = [];
        await using desktop = await desk(s, engine, { onState: (state) => reports.push(state) });
        const { db, proxy } = desktop;
        await Promise.all([db.read(acme, read), db.read(acme, read)]);
        proxy.cut();
        assert.deepEqual(await Promise.all([db.read(acme, read), db.read(acme, read)]), [[], []]);
        // Seen only when the transaction starts.
        proxy.plan({ at: starts[engine], does: "cut" });
        const call = db.read(acme, read);
        await pause(300);
        proxy.plan(undefined);
        assert.deepEqual(await call, []);
        assert.deepEqual(reports, []);
      }),
      t.test("RFC 16 rule 51: away under many calls: two reports", async (s) => {
        const reports: { works: boolean }[] = [];
        await using desktop = await desk(s, engine, { onState: (state) => reports.push(state) });
        const { db, proxy } = desktop;
        proxy.plan({ at: greetings, does: "cut" });
        proxy.cut();
        const many = () => Array.from({ length: 50 }, () => db.read(acme, read));
        await Promise.all(many().map((call) => assert.rejects(call, unavailable)));
        const late = many().map((call) => call.catch(() => {}));
        await pause(500);
        proxy.plan(undefined);
        // Between two tries, the pool may pause for longer than a caller waits.
        for (let isBack = false; !isBack; ) {
          isBack = await db.read(acme, read).then(
            () => true,
            () => false,
          );
        }
        await Promise.all([...many(), ...late]);
        assert.deepEqual(reports, [{ works: false }, { works: true }]);
      }),
    ]);
  });
}
