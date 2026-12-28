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

/** Runs in the process of the app. On the line "count", it says how many were made so far. */
const counting = `import { createHook } from "node:async_hooks";
  const made = { PROMISE: 0, Timeout: 0, Immediate: 0 };
  createHook({ init(_, type) { if (type in made) made[type] += 1; } }).enable();
  process.on("count", () => console.log("counted " + JSON.stringify(made)));
  ${known}`;
const openRoute = {
  "routes/open.ts": `import { route } from "@unpublished/sdk";
    export const open = route("GET /open", { from: "anyone", limit: "100000 per minute", handle: () => ["open"] });`,
};
type Made = Readonly<Record<"PROMISE" | "Timeout" | "Immediate", number>>;

/** For each request, on PostgreSQL. Whoever makes a request cheaper lowers its numbers here. */
const making = {
  open: { PROMISE: 88, Timeout: 2, Immediate: 0 },
  list: { PROMISE: 314, Timeout: 11, Immediate: 0 },
};

test("an open route and a list make exactly so many promises and timers", async (t) => {
  const app = await started(t, counting, { APP__CORE__ENVIRONMENT: "production", ...production }, openRoute);
  await addMember(app.database, app.workspace, agent);
  let counts = 0;
  const madeSoFar = async (): Promise<Made> => {
    counts += 1;
    app.tell("count");
    const all = () => [...app.output.stdout.matchAll(/^counted (.*)$/gm)];
    await app.said(new RegExp(`(?:^counted .*$[^]*){${counts}}`, "m"));
    return JSON.parse(all()[counts - 1]?.[1] ?? "");
  };
  const eachOf = async (path: string, as?: string): Promise<Made> => {
    const askOften = async () => {
      for (let time = 0; time < 100; time += 1) {
        const { status } = await app.send("GET", path, {
          headers: { Host: "desk.example.com" },
          ...(as !== undefined && { as }),
        });
        assert.equal(status, 200);
      }
    };
    await askOften(); // The first ones have more to do.
    const before = await madeSoFar();
    await askOften();
    const after = await madeSoFar();
    // The app also does something by itself now and then, which is less than half a promise for each request.
    const each = (type: keyof Made) => Math.round((after[type] - before[type]) / 100);
    return { PROMISE: each("PROMISE"), Timeout: each("Timeout"), Immediate: each("Immediate") };
  };
  assert.deepEqual(
    { open: await eachOf("/open"), list: await eachOf("/api/v1/tickets", ana) },
    making,
    "A request makes more or fewer promises or timers than before. If only Node.js or the driver of the database was updated, that is the reason: write down the new numbers. They belong to one version of both.",
  );
});
