// A request that reads asks the database in one transaction, and its rights are those of that transaction.
import assert from "node:assert/strict";
import { request } from "node:http";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { addMember } from "@unpublished/control-plane";
import { DatabaseError } from "@unpublished/database";
import { databaseForRequest } from "../../src/run/request-database.ts";
import { ana, kim, started, stranger } from "../support/app-with-rest.ts";
import { get } from "../support/started-app.ts";
import { engine } from "../support/watched-server.ts";

const agent = { user: ana, roles: ["agent"], known: ["agent"] };

/** Waits until the app sends nothing any more: it saves and cleans its connection after the answer. */
async function untilQuiet(statements: () => number): Promise<number> {
  for (let before = statements(); ; before = statements()) {
    await sleep(100);
    if (statements() === before) {
      return before;
    }
  }
}

/** The fewest of five times, because the app has something of its own to ask now and then. */
async function fewest(statements: () => number, ask: (time: number) => Promise<void>): Promise<number> {
  const taken: number[] = [];
  for (let time = 1; time <= 5; time += 1) {
    const before = await untilQuiet(statements);
    await ask(time);
    taken.push((await untilQuiet(statements)) - before);
  }
  return Math.min(...taken);
}

test("a list over REST sends as few messages as it can: the member with the roles, the records, and what a transaction needs", async (t) => {
  const { send, database, workspace, statements } = await started(t);
  await addMember(database, workspace, agent);
  assert.equal((await send("POST", "/api/v1/tickets", { as: ana, body: { name: "Door" } })).status, 201);
  const sent = await fewest(statements, async () => {
    assert.equal((await send("GET", "/api/v1/tickets", { as: ana })).json.records.length, 1);
  });
  assert.equal(sent, { postgres: 5, mariadb: 6 }[engine]);
});

const ofProjects = {
  "schema/project.json": {
    ...{ format: 1, id: "col_project", name: "project", plural: "projects", scope: "workspace" },
    fields: [{ id: "fld_project_name", name: "name", type: "string", required: true, personal: false }],
  },
  // Kim sees and changes only what is hers, so each rule has a condition.
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    const own = { where: ({ record, principal }) => record.createdBy.eq(principal.member) } as const;
    export const lead = defineRole("lead", { grants: [
      allow("project.create"), allow("project.read"), allow("project.update"), allow("project.rename")] });
    export const guest = defineRole("guest", { grants: [
      allow("project.create"), allow("project.read", own), allow("project.update", own),
      allow("project.rename")] });`,
  "routes/rename.ts": `import { id, route, string } from "@unpublished/sdk";
    export const rename = route("POST /projects/:project/rename", {
      writes: ["project"], action: "project.rename",
      params: { project: id("project") }, query: { name: string({ required: true }) },
      async handle({ params, query, data }) {
        await data.project.update(params.project, { name: query.name });
        return ["renamed"];
      },
    });`,
};

test("a change of one record needs 2 transactions and as few messages as it can, over REST and through a route, also if each right has a condition", async (t) => {
  const { send, database, workspace, statements } = await started(t, undefined, {}, ofProjects);
  const exactly = { postgres: 16, mariadb: 18 }[engine];
  for (const [user, role] of [
    [ana, "lead"],
    [kim, "guest"],
  ] as const) {
    await addMember(database, workspace, { user, roles: [role], known: ["lead", "guest"] });
    const { id } = (await send("POST", "/api/v1/projects", { as: user, body: { name: "Harbor" } })).json;
    const sent = await fewest(statements, async (time) => {
      const headers = { "If-Match": `"${time}"` };
      const { status, json } = await send("PATCH", `/api/v1/projects/${id}`, {
        ...{ as: user, headers, body: { name: `Harbor ${time}` } },
      });
      assert.deepEqual([status, json], [200, { id, version: time + 1 }]);
    });
    assert.equal(sent, exactly, role);
    const throughRoute = await fewest(statements, async (time) => {
      const { status, json } = await send("POST", `/projects/${id}/rename?name=Pier${time}`, { as: user });
      assert.deepEqual([status, json], [200, ["renamed"]]);
    });
    assert.equal(throughRoute, exactly, `${role}, through a route`);
  }
});

test("(S) whoever leaves before the action of their route begins changes nothing, and the log says nothing", async (t) => {
  const { send, database, workspace, port, holdAt, output } = await started(t, undefined, {}, ofProjects);
  await addMember(database, workspace, { user: ana, roles: ["lead"], known: ["lead", "guest"] });
  const { id } = (await send("POST", "/api/v1/projects", { as: ana, body: { name: "Harbor" } })).json;
  const before = output.stderr;
  const held = holdAt("project"); // The question whether the named record is there.
  const headers = { Authorization: `Bearer ${ana}` };
  const path = `/projects/${id}/rename?name=Pier`;
  const caller = request({ host: "127.0.0.1", port, path, headers, method: "POST" });
  caller.on("error", () => {}).end();
  const letGo = await held;
  caller.destroy();
  // These connections come after the end of that one, so the app has heard of it when they have their answers.
  await get(port, "/.ready");
  await get(port, "/.ready");
  letGo();
  const { json } = await send("GET", `/api/v1/projects/${id}`, { as: ana });
  assert.deepEqual([json.name, json.version], ["Harbor", 1]);
  assert.equal(output.stderr, before);
});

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

test("when the caller leaves early, no list is asked for, and the log says nothing", async (t) => {
  const { send, database, workspace, port, holdAt, hasSent, output } = await started(t);
  await addMember(database, workspace, agent);
  const before = output.stderr;
  // While the transaction begins, and while the member is looked up.
  for (const at of ["READ ONLY", "sys_member_role"]) {
    const held = holdAt(at);
    const headers = { Authorization: `Bearer ${ana}` };
    const caller = request({ host: "127.0.0.1", port, path: "/api/v1/tickets", headers });
    caller.on("error", () => {}).end();
    const letGo = await held;
    caller.destroy();
    // These connections come after the end of that one, so the app has heard of it when they have their answers.
    await get(port, "/.ready");
    await get(port, "/.ready");
    letGo();
    assert.equal((await send("GET", "/api/v1/tickets", { as: stranger })).status, 404, at);
  }
  assert.equal(hasSent("created_by"), false);
  assert.equal(output.stderr, before);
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
