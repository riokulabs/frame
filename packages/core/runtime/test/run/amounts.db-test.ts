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
      allow("price.create"), allow("price.read"), allow("price.workOut")] });
    export const guest = defineRole("guest", { grants: [
      allow("price.read", { fields: ["name"] }), allow("price.workOut")] });`,
  "routes/prices.ts": `import { Money, route, string } from "@unpublished/sdk";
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
