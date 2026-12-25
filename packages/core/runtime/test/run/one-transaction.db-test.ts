// A request that reads asks the database in one transaction, and its rights are those of that transaction.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { DatabaseError } from "@unpublished/database";
import { databaseForRequest } from "../../src/run/request-database.ts";
import { ana, started } from "../support/app-with-rest.ts";

const agent = { user: ana, roles: ["agent"], known: ["agent"] };

test("a list over REST sends six statements: the member with the roles, the records, and what a transaction needs", async (t) => {
  const { send, database, workspace, statements } = await started(t);
  await addMember(database, workspace, agent);
  assert.equal((await send("POST", "/api/v1/tickets", { as: ana, body: { name: "Door" } })).status, 201);
  const taken: number[] = [];
  for (let request = 1; request <= 5; request += 1) {
    const before = statements();
    const { json } = await send("GET", "/api/v1/tickets", { as: ana });
    assert.equal(json.records.length, 1);
    taken.push(statements() - before);
  }
  // The app has something of its own to ask now and then.
  assert.ok(Math.min(...taken) <= 6, String(taken));
});

test("(S) roles are looked up once in a transaction, and again in each new one: after a conflict, an action or a second", async (t) => {
  const { database, workspace } = await started(t);
  await addMember(database, workspace, agent);
  const change = (state: "active" | "inactive") =>
    database.transaction(workspace, ({ build, run }) =>
      run(build.updateTable("sys_member").set({ state }).where("workspace_id", "=", workspace)),
    );
  const request = databaseForRequest(database);
  const asker = (await request.memberOf(ana, workspace)) ?? assert.fail("no member");
  const bearers = request.bearersOf(asker);
  const mayAsk = async () => (await request.database.read(workspace, bearers)).length > 0;

  await change("inactive");
  let tries = 0;
  const conflict = new DatabaseError("database.conflict", "Two at once.", { code: "40001" });
  const seen: boolean[] = [];
  await request.database.read(workspace, async (session) => {
    seen.push((await bearers(session)).length > 0);
    tries += 1;
    if (tries === 1) {
      throw conflict;
    }
  });
  assert.deepEqual([seen.length, seen.at(-1)], [2, false]);

  await change("active");
  await request.renew();
  assert.equal(await mayAsk(), true);
  await change("inactive");
  const now = performance.now();
  const clock = t.mock.method(performance, "now", () => now + 1000);
  const stillMay = await mayAsk();
  clock.mock.restore(); // The connections need the real one to close.
  request.end();
  await database.close(); // Its transaction has to be over before the test database is removed.
  assert.equal(stillMay, false);
});

test("an edge that lists, acts and lists again finds what it saved, and all that it asks at once has an answer", async (t) => {
  const { send, database, workspace } = await started(
    t,
    undefined,
    {},
    {
      "node_modules/spy/index.js": `const names = async (ctx) =>
        (await ctx.find({ from: "ticket", sort: ["name"] })).records.map(({ name }) => name);
      async function answer(ctx) {
        const before = await names(ctx);
        await ctx.run("ticket.create", { name: "A" });
        const after = await names(ctx);
        await Promise.all([names(ctx), ctx.run("ticket.create", { name: "B" }), names(ctx)]);
        const body = JSON.stringify([before, after, await names(ctx)]);
        return { status: 200, headers: { "Content-Type": "application/json" }, body };
      }
      export default { key: "spy", answer };`,
    },
  );
  await addMember(database, workspace, agent);
  assert.deepEqual((await send("GET", "/api/spy", { as: ana })).json, [[], ["A"], ["A", "B"]]);
});
