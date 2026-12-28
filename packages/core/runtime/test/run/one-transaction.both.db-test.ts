// A request that reads asks the database in one transaction, and its rights are those of that transaction.
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { DatabaseError } from "@unpublished/database";
import { databaseForRequest } from "../../src/run/request-database.ts";
import { ana, known, started } from "../support/app-with-rest.ts";
import { production } from "../support/example-app.ts";

const agent = { user: ana, roles: ["agent"], known: ["agent"] };

test("(S) roles are looked up once in a transaction, and again in each new one: after a conflict, an action or a second", async (t) => {
  const { database, workspace } = await started(t);
  await addMember(database, workspace, agent);
  const change = (state: "active" | "inactive") =>
    database.transaction(workspace, ({ build, run }) =>
      run(build.updateTable("sys_member").set({ state }).where("workspace_id", "=", workspace)),
    );
  const own = databaseForRequest(database);
  const asker = (await own.memberOf(ana, workspace)) ?? assert.fail("no member");
  const bearers = own.bearersOf(asker);
  const mayAsk = async () => (await own.database.read(workspace, bearers)).length > 0;

  await change("inactive");
  let tries = 0;
  const conflict = new DatabaseError("database.conflict", "Two at once.", { code: "40001" });
  const seen: boolean[] = [];
  await own.database.read(workspace, async (session) => {
    seen.push((await bearers(session)).length > 0);
    tries += 1;
    if (tries === 1) {
      throw conflict;
    }
  });
  assert.deepEqual([seen.length, seen.at(-1)], [2, false]);

  await change("active");
  await own.renew();
  assert.equal(await mayAsk(), true);
  await change("inactive");
  const now = performance.now();
  const clock = t.mock.method(performance, "now", () => now + 1000);
  const stillMay = await mayAsk();
  clock.mock.restore(); // The connections need the real one to close.
  await own.end();
  await database.close(); // Its transaction has to be over before the test database is removed.
  assert.equal(stillMay, false);
});

/** In the process of the app. On the line "count", it says what was made so far. */
const counting = (what: "made" | "bytes") => `import { createHook } from "node:async_hooks";
  import { getHeapStatistics } from "node:v8";
  const made = { PROMISE: 0, Timeout: 0, Immediate: 0 };
  if ("${what}" === "made") createHook({ init(_, type) { if (type in made) made[type] += 1; } }).enable();
  process.on("count", () => console.log("counted " + JSON.stringify("${what}" === "made" ? made : { bytes: getHeapStatistics().total_allocated_bytes }) + "."));
  ${known}`;
const openRoute = {
  "routes/open.ts": `import { route } from "@unpublished/sdk";
    export const open = route("GET /open", { from: "anyone", limit: "1000000 per minute", handle: () => ({ hello: "world" }) });`,
};

test("a request makes no more promises and timers than it did", async (t) => {
  const all: string[] = [];
  for (const what of ["made", "bytes"] as const) {
    for (let start = 0; start < (what === "made" ? 5 : 3); start += 1) {
      const app = await started(t, counting(what), { APP__CORE__ENVIRONMENT: "production", ...production }, openRoute);
      await addMember(app.database, app.workspace, agent);
      let read = app.output.stdout.length;
      const count = async (): Promise<Record<string, number>> => {
        app.tell("count");
        for (;;) {
          const [, text] = /counted (\{.*\})\./.exec(app.output.stdout.slice(read)) ?? [];
          if (text !== undefined) {
            read = app.output.stdout.length;
            return JSON.parse(text);
          }
          await new Promise((goOn) => setTimeout(goOn, 5));
        }
      };
      for (const [name, path, as] of [
        ["open", "/open", undefined],
        ["list", "/api/v1/tickets", ana],
      ] as const) {
        const times = what === "made" ? 100 : 400;
        const ask = async () => {
          for (let time = 0; time < times; time += 1) {
            const { status } = await app.send("GET", path, { headers: { Host: "desk.example.com" }, ...(as && { as }) });
            assert.equal(status, 200);
          }
        };
        await ask();
        const windows: string[] = [];
        for (let window = 0; window < 3; window += 1) {
          const before = await count();
          await ask();
          const after = await count();
          windows.push(Object.entries(after).map(([type, value]) => `${type} ${(value - (before[type] ?? 0)) / times}`).join(" "));
        }
        all.push(`${name} ${what} start ${start}: ${windows.join(" | ")}`);
        t.diagnostic(all.at(-1) ?? "");
      }
    }
  }
  assert.deepEqual(all, []);
});
