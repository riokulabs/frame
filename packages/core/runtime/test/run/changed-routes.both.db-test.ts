// An app that changes what the plugin for REST answers, on a real database.
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { request } from "node:http";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { ana, joined, kim, started } from "../support/app-with-rest.ts";

const files = {
  // Loaded in the order of their paths. The second one sees what the first one added.
  "routes/a.ts": `import { extend, refuse, remove, replace, route } from "@unpublished/sdk";
    export const make = route("POST /make", { writes: ["ticket"], action: "ticket.make",
      handle: ({ data }) => (data.ticket as any).create({ name: "Broken" }) });
    export const more = extend("GET /api/v1/tickets/:ticket", { async after({ params, query, answer, data }) {
      if (query.select === "name") { refuse("Not like this."); }
      if (query.select === "customer" || query.select === "team") {
        console.log("waiting");
        await new Promise((goOn) => process.once("goOn" as never, goOn));
      }
      if (query.select === "team") { return { count: "nobody waits" }; }
      return { ...answer, seen: Object.keys(answer ?? {}).includes("name"), count: await data.ticket!.count(),
        page: "/tickets/" + params.ticket }; } });
    export const list = replace("GET /api/v1/tickets", { handle: ({ data }) => data.ticket!.page({ limit: 1 }) });
    export const create = replace("POST /api/v1/tickets", { writes: ["ticket"], action: "ticket.open",
      handle: async ({ data }) => ({ opened: (await (data.ticket as any).create({ name: "New" })).version }) });
    export const noQuery = remove("POST /api/v1/tickets/.query");`,
  "routes/b.ts": `import { around, extend } from "@unpublished/sdk";
    export const last = extend("GET /api/v1/tickets/:id", { after({ answer }) {
      if (answer?.count === "nobody waits") { console.log("the second one began"); }
      return { page: answer?.page, seen: answer?.seen, count: answer?.count, last: true }; } });
    export const wrong = extend("GET /api/v1/customers", { after: () => { throw new Error("The password is hunter2"); } });
    export const ruled = around("GET /api/v1/tickets", async (_, next) => { (await next()).headers["x-rule"] = "ran"; });`,
  "access/roles.ts": `import { allow, defineRole, except } from "@unpublished/sdk";
    export const agent = defineRole("agent", { grants: ["ticket.make", "ticket.open", "ticket.read", "customer.read"].map((right) => allow(right)) });
    export const guest = defineRole("guest", { grants: [allow("ticket.make"), allow("ticket.create"), allow("ticket.read", { fields: except("name"),
      where: ({ record, principal }) => record.createdBy.eq(principal.member) })] });`,
};

test("(S) after gets only what this caller may read, and a replaced or closed address opens nothing, and its code counts for its request", async (t) => {
  const app = await started(t, undefined, { APP__CORE__REQUESTS_AT_ONCE: "10" }, files);
  const { send } = app;
  await joined(app.database, app.workspace, ana, "agent");
  await joined(app.database, app.workspace, kim, "guest");
  const make = async (as: string): Promise<string> => (await send("POST", "/make", { as })).json.id;
  const [ofAna, ofKim] = [await make(ana), await make(kim)];
  const one = async (id: string, as: string, query = "") => send("GET", `/api/v1/tickets/${id}${query}`, { as });
  const [seenByAna, seenByKim] = await Promise.all([one(ofKim, ana), one(ofKim, kim)]);
  assert.deepEqual(seenByAna.json, { page: `/tickets/${ofKim}`, seen: true, count: 2, last: true });
  assert.deepEqual(seenByKim.json, { page: `/tickets/${ofKim}`, seen: false, count: 1, last: true });
  // A refusal comes out as it was: `after` does not run.
  assert.deepEqual(
    [(await one(ofAna, kim)).json.code, (await one("7", ana)).json.code],
    ["data.not_found", "data.not_found"],
  );
  assert.equal((await one(ofAna, ana, "?select=name")).json.code, "action.refused");
  const failed = await send("GET", "/api/v1/customers", { as: ana });
  assert.deepEqual([failed.status, failed.json.code], [500, "system.unexpected"]);

  const list = await send("GET", "/api/v1/tickets", { as: ana });
  assert.deepEqual([list.status, list.json.records.length, list.headers["x-rule"]], [200, 1, "ran"]);
  assert.equal((await send("GET", "/api/v1/tickets", { headers: await app.link() })).status, 401);
  // Kim has the right to the action behind the old address, and that opens nothing at the new one.
  const refused = await send("POST", "/api/v1/tickets", { as: kim });
  assert.deepEqual([refused.status, refused.json.code], [403, "access.denied"]);
  assert.equal((await send("POST", "/api/v1/tickets/.query", { as: ana, body: {} })).status, 404);
  assert.equal((await app.rows()).tickets.length, 2);
  assert.deepEqual((await send("POST", "/api/v1/ticket%73", { as: ana })).json, { opened: 1 });
  const { tickets, actions } = await app.rows();
  assert.deepEqual([tickets.length, actions], [3, ["ticket.make", "ticket.make", "ticket.open"]]);

  // Whoever hangs up keeps the place of the request as long as `after` runs. An eleventh one still gets in.
  const callers = Array.from({ length: 11 }, (_, index) => {
    // Half of them ask for records when they go on, and the others leave it to the next file.
    const path = `/api/v1/tickets/${ofAna}?select=${index % 2 === 0 ? "customer" : "team"}`;
    const caller = request({ host: "127.0.0.1", port: app.port, path, headers: { Authorization: `Bearer ${ana}` } });
    caller.on("error", () => {}).end();
    return caller;
  });
  await until(() => app.output.stdout.split("waiting\n").length === 12);
  for (const caller of callers) {
    caller.destroy();
  }
  await pause(100); // Nothing says from outside that the app has heard of it.
  const statusNow = async () => (await send("GET", "/api/v1/tickets", { as: ana })).status;
  assert.equal(await statusNow(), 503);
  app.tell("goOn");
  await until(async () => (await statusNow()) === 200);
  assert.doesNotMatch(app.output.stdout, /the second one began/u);
  assert.doesNotMatch(app.output.stderr, /tickets\/:ticket (?:had|asked)/u);
});

async function until(isSo: () => boolean | Promise<boolean>): Promise<void> {
  const end = performance.now() + 10_000;
  while (!(await isSo())) {
    assert.ok(performance.now() < end, "it never came");
    await pause(20);
  }
}
