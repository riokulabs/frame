// RFC 34 rules 21 to 24 in a running app: a route calculates a price, and the caller hears why it cannot be saved.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ana, joined, kim, started } from "../support/app-with-rest.ts";

const files = {
  "schema/price.json": {
    ...{ format: 1, id: "col_price", name: "price", plural: "prices", scope: "workspace" },
    fields: [
      { id: "fld_price_name", name: "name", type: "string", required: true, personal: false },
      { id: "fld_price_total", name: "total", type: "money", personal: false },
    ],
  },
  // Ana reads everything, and Kim no total.
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    export const lead = defineRole("lead", { grants: [
      allow("price.create"), allow("price.read"), allow("price.workOut"), allow("price.split"),
      allow("price.search")] });
    export const guest = defineRole("guest", { grants: [
      allow("price.read", { fields: ["name"] }), allow("price.workOut")] });`,
  // Two names with different results for the same number, and a service with a third one.
  "services/pricing.ts": `import { service } from "@unpublished/sdk";
    export const pricing = service("pricing", { rounds: { net: { digits: 0, rule: "half to even" } } },
      ({ round }) => ({ whole: async (value) => round(value, "net") }));`,
  "actions/split.ts": `import { defineAction, Money, money, string } from "@unpublished/sdk";
    import { pricing } from "../services/pricing.ts";
    export const split = defineAction("price.split", {
      summary: "Works out three prices", risk: "low", writes: ["price"],
      input: { amount: string({ required: true }) }, output: { up: money(), down: money(), whole: money() },
      rounds: { net: { digits: 2, rule: "half away from zero" }, part: { digits: 2, rule: "toward zero" } },
      async run(ctx, { amount }) {
        const exact = Money.from({ amount, currency: "EUR" }).times("2.5");
        const totals = {
          up: ctx.round(exact, "net"), down: ctx.divide(exact, 1, "part"), whole: await ctx.use(pricing).whole(exact),
        };
        for (const [name, total] of Object.entries(totals)) await ctx.data.price.create({ name, total });
        return totals;
      },
    });`,
  "routes/prices.ts": `import { lt, Money, route, string } from "@unpublished/sdk";
    // The same code in a route that only reads and in one that changes something.
    const search = {
      rounds: { net: { digits: 2, rule: "toward zero" } },
      async handle({ body: { amount, by }, data, round, divide }) {
        const exact = Money.from({ amount, currency: "EUR" });
        const total = by === undefined ? exact : round(exact, by);
        const found = await data.price.count({ total: lt(total) });
        return { total, third: divide(total, 3, "net"), found };
      },
    };
    const body = { amount: string({ required: true }), by: string() };
    export const looking = route("QUERY /search", { ...search, body });
    export const searching = route("POST /search", { ...search, body, writes: ["price"], action: "price.search" });
    export const workOut = route("POST /prices", {
      writes: ["price"], action: "price.workOut",
      body: { amount: string({ required: true }), factor: string({ required: true }), other: string() },
      async handle({ body: { amount, factor, other }, data }) {
        await data.price.create({ name: "before" });
        const total = Money.from({ amount, currency: "EUR" }).times(factor);
        const { id } = await data.price.create({ name: "after", total });
        return { id, total: other ? total.plus({ amount: "1", currency: other }) : total };
      },
    });`,
};

test("a route saves what it has calculated, and with too many digits nothing, and only a reader of the field hears its name", async (t) => {
  const { send, database, workspace } = await started(t, undefined, {}, files);
  await joined(database, workspace, ana, "lead");
  await joined(database, workspace, kim, "guest");
  const workOut = (as: string, body: object) => send("POST", "/prices", { as, body });
  const made = await workOut(ana, { amount: "19.99", factor: "1.25" });
  assert.deepEqual([made.status, made.json.total], [200, { amount: "24.9875", currency: "EUR" }]);
  const saved = await send("GET", `/api/v1/prices/${made.json.id}`, { as: ana });
  assert.deepEqual(saved.json.total, { amount: "24.9875", currency: "EUR" });

  for (const [as, fields] of [
    [ana, ["total"]],
    [kim, undefined],
  ] as const) {
    const { status, json } = await workOut(as, { amount: "19.99", factor: "0.333" });
    assert.deepEqual([status, json.code, json.fields], [422, "decimal.rounding_needed", fields]);
    assert.match(json.title, /price\.workOut .* which has 4\./u);
    assert.doesNotMatch(`${json.title} ${json.fix}`, /19\.99|6\.65667|0\.333/u);
  }
  const mixed = await workOut(ana, { amount: "1", factor: "1", other: "USD" });
  assert.deepEqual([mixed.status, mixed.json.code], [422, "money.currency_mismatch"]);
  // From outside, a text with too many digits is a wrong value, as before.
  const total = { amount: "1.23456", currency: "EUR" };
  const sent = await send("POST", "/api/v1/prices", { as: ana, body: { name: "sent", total } });
  assert.deepEqual([sent.status, sent.json.code], [422, "input.invalid"]);
  // Two of the first request, and nothing of all the others.
  const { records } = (await send("GET", "/api/v1/prices", { as: ana })).json;
  assert.deepEqual(records.map(({ name }: { name: string }) => name).sort(), ["after", "before"]);
});

test("an action and its service round by their own names, and the answer, the record and the history have the same amounts", async (t) => {
  const { send, database, workspace } = await started(t, undefined, {}, files);
  await joined(database, workspace, ana, "lead");
  const eur = (amount: string) => ({ amount, currency: "EUR" });
  // 19.99 times 2.5 is 49.975.
  const expected = { up: eur("49.98"), down: eur("49.97"), whole: eur("50") };
  const made = await send("POST", "/api/v1/prices/split", { as: ana, body: { amount: "19.99" } });
  assert.deepEqual([made.status, made.json], [200, expected]);
  const { records } = (await send("GET", "/api/v1/prices", { as: ana })).json;
  const byName = records.map(({ name, total }: { name: string; total: object }) => [name, total]);
  // The field has four decimal places.
  const saved = { up: eur("49.9800"), down: eur("49.9700"), whole: eur("50.0000") };
  assert.deepEqual(Object.fromEntries(byName), saved);
  const kept = await database.read(workspace, ({ build, rows }) =>
    rows(build.selectFrom("sys_change_values").select("values").where("workspace_id", "=", workspace), {
      values: "json",
    }),
  );
  const history = JSON.stringify(kept);
  for (const { amount } of Object.values(expected)) {
    assert.ok(history.includes(amount), `${amount} is not in ${history}`);
  }
  assert.ok(!history.includes("49.975"));
});

test("a route rounds by its own names, and says the same of an amount that does not fit, whether it changes something or not", async (t) => {
  const { send, database, workspace, output } = await started(t, undefined, {}, files);
  await joined(database, workspace, ana, "lead");
  // The one that changes something is an action, and has its name.
  for (const [method, name] of [
    ["QUERY", "QUERY /search"],
    ["POST", "price.search"],
  ] as const) {
    const ask = async (body: object) => {
      const { status, json } = await send(method, "/search", { as: ana, body });
      return [status, json.code ?? json];
    };
    const [total, third] = [
      { amount: "49.97", currency: "EUR" },
      { amount: "16.65", currency: "EUR" },
    ];
    assert.deepEqual(await ask({ amount: "49.97555", by: "net" }), [200, { total, third, found: 0 }], method);
    // A field of this type has four decimal places. A rounded value would find other records.
    assert.deepEqual(await ask({ amount: "49.97555" }), [422, "decimal.rounding_needed"], method);
    const { json } = await send(method, "/search", { as: ana, body: { amount: "49.97555" } });
    assert.ok(json.title.startsWith(`${name} calculated `), json.title);
    // They may have sent no number, so nobody asks for another one.
    assert.match(`${json.title} ${json.fix}`, /Tell the operator the number.* Give the number in `request`/u);
    const code = method === "POST" ? "action.undeclared" : "system.unexpected";
    assert.deepEqual(await ask({ amount: "49.97555", by: "tax" }), [500, code], method);
  }
  // Whoever wrote the route finds the place in the log, and nobody an amount.
  assert.match(output.stderr + output.stdout, /routes\/prices\.ts:\d+/u);
  assert.doesNotMatch(output.stderr + output.stdout, /49\.97/u);
});
