// `can` in a whole app: it agrees with what `data` and the actions then do, and a forgotten `await` shows nothing.
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { ana, kim, started, stranger, tom } from "../support/app-with-rest.ts";

const files = {
  "schema/line.json": {
    ...{ format: 1, id: "col_line", name: "line", plural: "lines", scope: "workspace" },
    fields: [
      { id: "fld_line_name", name: "name", type: "string", required: true, personal: false },
      { id: "fld_line_price", name: "price", type: "integer", personal: false },
    ],
  },
  "services/prices.ts": `import { service } from "@unpublished/sdk";
    export const prices = service("prices", ({ can }) => ({
      may: () => can("line.read", "price"),
      forget: (line: any) => { if (!can("line.read", "price")) delete line.price; return line; } }));`,
  // The lines are read with the code of an action that has a role, as somebody would do who hides the price by hand.
  "routes/lines.ts": `import { around, reply, route } from "@unpublished/sdk"; import { prices } from "../services/prices.ts";
    const line = () => ({ name: "Chain", price: 4711 });
    export const says = route("GET /says", { handle: async ({ can, use }) => ({
      price: await can("line.read", "price"), service: await use(prices).may(), send: await can("line.send"), remove: await can("line.delete") }) });
    export const sum = route("GET /sum", { handle: async ({ data }) => ({ sum: await data.line!.sum("price") }) });
    export const good = route("GET /good", { handle: async ({ can }) => {
      const kept = can("line.read", "price");
      const [first, second] = await Promise.all([can("line.read", "price"), can("line.send")]);
      return { answers: [first, second, await kept] }; } });
    export const forgets = route("GET /forgets", { handle: ({ can }) => {
      const shown: any = line(); if (!can("line.read", "price")) delete shown.price; return shown; } });
    export const twice = route("GET /twice", { handle: async ({ can }) => {
      const shown: any = line(); await can("line.read", "price"); if (!can("line.read", "price")) delete shown.price;
      await can("line.read", "price"); return reply(shown, { headers: { "x-price": String(shown.price) } }); } });
    export const inService = route("GET /in-service", { handle: ({ use }) => use(prices).forget(line()) });
    export const ruled = route("GET /ruled", { handle: () => ["done"] });
    export const rule = around("GET /ruled", async ({ can }, next) => {
      const shown: any = line(); await next(); if (!can("line.read", "price")) delete shown.price; return shown; });
    export const streamed = route("GET /streamed", { handle: ({ can }) => new Response(new ReadableStream({
      async pull(to) { const shown: any = line(); if (!can("line.read", "price")) delete shown.price;
        to.enqueue(new TextEncoder().encode(JSON.stringify(shown))); to.close(); } })) });
    export const asRole = route("GET /as-role", { runsAs: "all", handle: async (given) => ({
      price: await (given as any).can("line.read", "price") }) });`,
  "actions/line.ts": `import { defineAction, target } from "@unpublished/sdk";
    export const send = defineAction("line.send", { summary: "Sends it", input: { line: target("line") }, output: {}, risk: "low",
      run: async () => ({}) });
    export const add = defineAction("line.add", { summary: "Adds one", input: {}, output: {}, risk: "low", writes: ["line"],
      async run({ can, data }) { if (!can("line.read", "price")) return {}; await data.line!.create({ name: "Forgotten" }); return {}; } });`,
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    const own = { where: ({ record, principal }) => record.createdBy.eq(principal.member) } as const;
    const base = ["line.create", "line.add"].map((right) => allow(right));
    export const all = defineRole("all", { grants: [...base, ...["line.read", "line.send", "line.delete"].map((right) => allow(right))] });
    export const some = defineRole("some", { grants: [...base, allow("line.read", { fields: ["name"] }),
      allow("line.read", { ...own, fields: ["name", "price"] }), allow("line.send", own), allow("line.delete")] });
    export const few = defineRole("few", { grants: [allow("line.read", { fields: ["name"] })] });`,
};

/** Ana has the role `all`, Tom `some`, Kim `few`, and the fourth has both of the last. */
async function shop(t: TestContext) {
  const app = await started(t, undefined, {}, files);
  for (const [user, roles] of [
    [ana, ["all"]],
    [tom, ["some"]],
    [kim, ["few"]],
    [stranger, ["some", "few"]],
  ] as const) {
    await addMember(app.database, app.workspace, { user, roles, known: ["all", "some", "few"] });
  }
  const made = await app.send("POST", "/api/v1/lines", { as: ana, body: { name: "Chain", price: 4711 } });
  assert.equal(made.status, 201, made.body);
  return { ...app, line: String(made.json.id) };
}

test("(S) can says of a field what a sum does, and never yes to an action that is then refused", async (t) => {
  const { send, line } = await shop(t);
  const seen = [];
  for (const as of [ana, tom, kim, stranger]) {
    const { json } = await send("GET", "/says", { as });
    const sum = await send("GET", "/sum", { as });
    const sent = await send("POST", `/api/v1/lines/${line}/send`, { as });
    seen.push([json, sum.json, sent.status]);
  }
  const says = (price: boolean, action: boolean, remove: boolean) => ({ price, service: price, send: action, remove });
  assert.deepEqual(
    seen.map(([said, sum, sent]) => [said, sum.code ?? sum, sent]),
    [
      [says(true, true, true), { sum: "4711" }, 204],
      [says(false, false, true), "access.field_not_readable", 403],
      [says(false, false, false), "access.field_not_readable", 403],
      [says(false, false, true), "access.field_not_readable", 403],
    ],
  );
});

test("(S) a can for which nobody waited shows no price and saves nothing", async (t) => {
  const { send, output } = await shop(t);
  assert.deepEqual((await send("GET", "/good", { as: kim })).json, { answers: [false, false, false] });
  for (const path of ["/forgets", "/twice", "/in-service", "/ruled"]) {
    const answer = await send("GET", path, { as: kim });
    assert.deepEqual([path, answer.status, answer.json.code], [path, 500, "system.unexpected"]);
    assert.doesNotMatch(JSON.stringify([answer.body, answer.headers]), /4711/u, path);
  }
  assert.match(output.stderr + output.stdout, /Nobody waited for the answer of can\("line\.read", "price"\)/u);
  assert.equal((await send("POST", "/api/v1/lines/add", { as: ana })).json.code, "action.failed");
  assert.deepEqual((await send("GET", "/api/v1/lines", { as: ana })).body.includes("Forgotten"), false);
});

test("(S) after the end of the code, and with the rights of a role, can throws and never answers", async (t) => {
  const { send } = await shop(t);
  const streamed = await send("GET", "/streamed", { as: kim }).then(
    ({ body }) => body,
    () => "broken off",
  );
  assert.doesNotMatch(streamed, /4711/u);
  const { status, json } = await send("GET", "/as-role", { as: kim });
  assert.deepEqual([status, json.code], [500, "system.unexpected"]);
});
