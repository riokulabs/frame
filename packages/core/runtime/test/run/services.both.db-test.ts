// Services of a whole app on a real database: each piece of code gets one with its own rights.
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { ana, joined, kim, started, tom } from "../support/app-with-rest.ts";

const files = {
  "services/tickets.ts": `import { service, singleton } from "@unpublished/sdk";
    let made = 0;
    export const once = singleton("once", { create: () => ({ number: (made += 1) }) });
    // Waits until two have come, so that two requests are in it at the same time.
    let waiting: (() => void) | undefined;
    const meet = () => new Promise<void>((goOn) => {
      if (waiting === undefined) { waiting = goOn; } else { waiting(); waiting = undefined; goOn(); } });
    export const tickets = service("tickets", ({ data }) => {
      const asked: number[] = [];
      return {
        async count() { const all = await data.ticket!.count(); asked.push(Number(all)); return [...asked]; },
        async together() { await meet(); await data.ticket!.count(); await meet(); return this.count(); },
        write: () => (data.ticket as any).create({ name: "No" }),
      };
    });
    export const outer = service("outer", ({ use }) => ({
      count: () => use(tickets).count(), write: () => use(tickets).write() }));`,
  "routes/tickets.ts": `import { route } from "@unpublished/sdk"; import { once, outer, tickets } from "../services/tickets.ts";
    export const number = route("GET /number", { handle: ({ use }) => use(once).number });
    export const count = route("GET /count", { handle: ({ use }) => use(outer).count() });
    export const together = route("GET /together", { handle: ({ use }) => use(tickets).together() });
    export const write = route("GET /write", { handle: ({ use }) => use(outer).write() });`,
  "actions/ticket.ts": `import { defineAction, text } from "@unpublished/sdk"; import { once, outer, tickets } from "../services/tickets.ts";
    const about = { summary: "A test", input: {}, risk: "low", output: { seen: text() } } as const;
    // The first is that of the caller, the second that of the role, and the third again that of the caller.
    export const both = defineAction("ticket.both", { ...about, calls: ["ticket.asAgent"], async run(ctx) {
      const first = await ctx.use(tickets).count();
      const { seen } = await ctx.run("ticket.asAgent", {});
      return { seen: JSON.stringify([first, JSON.parse(String(seen)), await ctx.use(outer).count(), ctx.use(once).number]) }; } });
    export const asAgent = defineAction("ticket.asAgent", { ...about, runsAs: "agent", async run(ctx) {
      return { seen: JSON.stringify(await ctx.use(outer).count()) }; } });`,
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    const own = { where: ({ record, principal }) => record.createdBy.eq(principal.member) } as const;
    const all = ["ticket.create", "ticket.both", "ticket.asAgent"].map((right) => allow(right));
    export const agent = defineRole("agent", { grants: [...all, allow("ticket.read")] });
    export const guest = defineRole("guest", { grants: [...all, allow("ticket.read", own)] });`,
};

/** Ana sees all three tickets, and Kim only her own. */
async function desk(t: TestContext) {
  const app = await started(t, undefined, {}, files);
  await joined(app.database, app.workspace, ana, "agent");
  await joined(app.database, app.workspace, kim, "guest");
  for (const [as, name] of [
    [ana, "A"],
    [ana, "B"],
    [kim, "K"],
  ] as const) {
    assert.equal((await app.send("POST", "/api/v1/tickets", { as, body: { name } })).status, 201);
  }
  return app;
}

test("(S) a service has the rights of whoever uses it, also for two members at once, and keeps nothing for the next request", async (t) => {
  const { send } = await desk(t);
  const count = async (path: string, as: string) => (await send("GET", path, { as })).json;
  assert.deepEqual(await Promise.all([count("/together", ana), count("/together", kim)]), [[3], [1]]);
  assert.deepEqual([await count("/count", ana), await count("/count", kim)], [[3], [1]]);
});

test("(S) an action with a role of its own has services of its own, and whoever called it never gets them", async (t) => {
  const { send } = await desk(t);
  const { status, json } = await send("POST", "/api/v1/tickets/both", { as: kim });
  assert.equal(status, 200, JSON.stringify(json));
  // Kim sees one ticket before and after, and the role of the called action three. What is made once is the same everywhere.
  assert.deepEqual(JSON.parse(json.seen), [[1], [3], [1, 1], 1]);
  assert.equal((await send("GET", "/number", { as: ana })).json, 1);
});

const shop = {
  "schema/line.json": {
    ...{ format: 1, id: "col_line", name: "line", plural: "lines", scope: "workspace" },
    fields: [
      { id: "fld_line_name", name: "name", type: "string", required: true, personal: false },
      { id: "fld_line_price", name: "price", type: "integer", personal: false },
    ],
  },
  "services/rights.ts": `import { service } from "@unpublished/sdk";
    export const rights = service("rights", ({ can }) => ({ price: () => can("line.read", "price"), send: () => can("line.send") }));`,
  "routes/lines.ts": `import { route } from "@unpublished/sdk"; import { rights } from "../services/rights.ts";
    export const says = route("GET /says", { handle: async ({ can, use }) => [
      await can("line.read", "price"), await use(rights).price(), await can("line.send"), await use(rights).send()] });
    export const sum = route("GET /sum", { handle: async ({ data }) => ({ sum: await data.line!.sum("price") }) });
    export const asRole = route("GET /as-role", { runsAs: "all", handle: ({ use }) => use(rights).price() });`,
  "actions/line.ts": `import { defineAction, boolean, target } from "@unpublished/sdk";
    export const send = defineAction("line.send", { summary: "Sends it", input: { line: target("line") }, risk: "low",
      output: { price: boolean() }, run: async ({ can }) => ({ price: await can("line.read", "price") }) });`,
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    const own = { where: ({ record, principal }) => record.createdBy.eq(principal.member) } as const;
    export const all = defineRole("all", { grants: ["line.create", "line.read", "line.send"].map((right) => allow(right)) });
    export const some = defineRole("some", { grants: [allow("line.read", { fields: ["name"] }),
      allow("line.read", { ...own, fields: ["name", "price"] }), allow("line.send")] });
    export const few = defineRole("few", { grants: [allow("line.read", { fields: ["name"] })] });`,
};

test("(S) can says of a field what a sum does, and of an action what happens, and throws for a role", async (t) => {
  const { database, workspace, send } = await started(t, undefined, {}, shop);
  for (const [user, role] of [
    [ana, "all"],
    [tom, "some"],
    [kim, "few"],
  ] as const) {
    await addMember(database, workspace, { user, roles: [role], known: ["all", "some", "few"] });
  }
  const { json: line } = await send("POST", "/api/v1/lines", { as: ana, body: { name: "Chain", price: 4711 } });
  const seen = [];
  for (const as of [ana, tom, kim]) {
    const [says, sum] = [await send("GET", "/says", { as }), await send("GET", "/sum", { as })];
    const sent = await send("POST", `/api/v1/lines/${line.id}/send`, { as });
    seen.push([says.json, sum.json.code ?? sum.json, sent.json.code ?? sent.json]);
  }
  assert.deepEqual(seen, [
    [[true, true, true, true], { sum: "4711" }, { price: true }],
    [[false, false, true, true], "access.field_not_readable", { price: false }],
    [[false, false, false, false], "access.field_not_readable", "access.denied"],
  ]);
  assert.equal((await send("GET", "/as-role", { as: kim })).json.code, "system.unexpected");
});
