// An app that changes what the plugin for REST answers, on a real database.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ana, joined, kim, started } from "../support/app-with-rest.ts";

const files = {
  // Loaded in the order of their paths. The second one sees what the first one added.
  "routes/a.ts": `import { extend, refuse, remove, replace, route } from "@unpublished/sdk";
    export const make = route("POST /make", { writes: ["ticket"], action: "ticket.make",
      handle: ({ data }) => (data.ticket as any).create({ name: "Broken" }) });
    export const more = extend("GET /api/v1/tickets/:ticket", { async after({ params, query, answer, data }) {
      if (query.select === "name") { refuse("Not like this."); }
      return { ...answer, seen: Object.keys(answer ?? {}).includes("name"), count: await data.ticket!.count(),
        page: "/tickets/" + params.ticket }; } });
    export const list = replace("GET /api/v1/tickets", { handle: ({ data }) => data.ticket!.find({ limit: 1 }) });
    export const create = replace("POST /api/v1/tickets", { roles: ["agent"], handle: () => ({ made: "nothing" }) });
    export const noQuery = remove("POST /api/v1/tickets/.query");`,
  "routes/b.ts": `import { around, extend } from "@unpublished/sdk";
    export const last = extend("GET /api/v1/tickets/:id", { after: ({ answer }) => ({ page: answer?.page, seen: answer?.seen,
      count: answer?.count, last: true }) });
    export const wrong = extend("GET /api/v1/customers", { after: () => { throw new Error("The password is hunter2"); } });
    export const ruled = around("GET /api/v1/tickets", async (_, next) => { (await next()).headers["x-rule"] = "ran"; });`,
  "access/roles.ts": `import { allow, defineRole, except } from "@unpublished/sdk";
    export const agent = defineRole("agent", { grants: ["ticket.make", "ticket.read", "customer.read"].map((right) => allow(right)) });
    export const guest = defineRole("guest", { grants: [allow("ticket.make"), allow("ticket.read", { fields: except("name"),
      where: ({ record, principal }) => record.createdBy.eq(principal.member) })] });`,
};

test("(S) after gets only what this caller may read, and a replaced or closed address opens nothing", async (t) => {
  const app = await started(t, undefined, {}, files);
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
  assert.equal((await send("POST", "/api/v1/tickets", { as: kim, body: { name: "No" } })).status, 403);
  assert.equal((await send("POST", "/api/v1/ticket%73", { as: ana })).json.made, "nothing");
  assert.equal((await send("POST", "/api/v1/tickets/.query", { as: ana, body: {} })).status, 404);
  assert.equal((await app.rows()).tickets.length, 2);
});
