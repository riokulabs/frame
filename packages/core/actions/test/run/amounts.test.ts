// RFC 34 rules 21 to 24: a calculated amount in all that code hands over, and what the caller hears if it does not fit.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type ActionContext,
  AmountError,
  type CatalogField,
  Decimal,
  decimal,
  defineAction,
  Money,
  money,
} from "@unpublished/contracts";
import { hook } from "../support/before-hooks.ts";
import { type AppOptions, appOf, knownJob } from "../support/runner.ts";

const eur = (amount: string) => Money.from({ amount, currency: "EUR" });
const price = decimal({ precision: 6, scale: 2 });
const about = { summary: "Test", risk: "low" } as const;
const heard: unknown[] = [];
/** Takes an amount and gives it back. */
const take = defineAction("note.take", {
  ...{ ...about, input: { price, fee: money() }, output: { price, fee: money() } },
  run: async (_ctx, input) => {
    heard.push(input);
    return {
      price: Decimal.from(input.price ?? "0").times(2),
      ...(input.fee && { fee: Money.from(input.fee).times(2) }),
    };
  },
});
const job: CatalogField = {
  ...{ type: "decimal", settings: { precision: 6, scale: 2 }, required: true, nullable: false, notEmpty: false },
};

const tell = knownJob("note.tell", { price: job });

/** Runs this as the code of `note.add`, beside `note.take`. */
async function outcomeOf(run: (ctx: ActionContext) => unknown, more: object = {}, options: AppOptions = {}) {
  heard.length = 0;
  const add = defineAction("note.add", {
    ...{
      ...about,
      input: { price },
      output: {},
      writes: ["note"],
      calls: ["note.take"],
      ...more,
    },
    run: async (ctx: ActionContext) => {
      await ctx.data["note"]?.create({ title: "before" });
      await run(ctx);
      return {};
    },
  });
  const app = appOf({ definitions: [take, add], jobs: [tell], ...options });
  return { app, answer: await app.run("note.add", { price: "1" }) };
}

test("a calculated amount is the text of it in an output, a job, a hook and another action, and none is rounded without a word", async () => {
  const twice = await appOf({ definitions: [take] }).run("note.take", {
    price: "1.25",
    fee: { amount: "1", currency: "EUR" },
  });
  assert.deepEqual("output" in twice && twice.output, { price: "2.5", fee: { amount: "2", currency: "EUR" } });

  const { app, answer } = await outcomeOf(async (ctx) => {
    assert.deepEqual(await ctx.run("note.take", { price: Decimal.from("0.5").plus("0.75"), fee: eur("3") }), {
      ...{ price: "2.5", fee: { amount: "6", currency: "EUR" } },
    });
    ctx.later(tell.definition, { price: Decimal.from("0.1").plus("0.2") });
  });
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.deepEqual(heard, [{ price: "1.25", fee: { amount: "3", currency: "EUR" } }]);
  assert.deepEqual(
    app.data.jobs.map(({ input }) => input),
    [{ price: "0.3" }],
  );

  const raising = {
    ...hook("app.raise", (_ctx, { input }) => ({ input: { ...input, price: Decimal.from("3").times(3) } })),
  };
  const raised = { ...raising, hook: { ...raising.hook, on: "note.take" } };
  await appOf({ definitions: [take], more: { hooks: [raised] } }).run("note.take", { price: "1" });
  assert.deepEqual(heard.at(-1), { price: "9" });

  const third = () => Decimal.from("0.333");
  const field = new AmountError("decimal.rounding_needed", "fee: It has 4.", { places: 4, fields: ["fee"] });
  const [asCaller, asRole] = [{ refuse: () => field }, { runsAs: "robot" }];
  const cases: readonly (readonly [Awaited<ReturnType<typeof outcomeOf>>, code: string, by: string, more: object])[] = [
    [await outcomeOf((ctx) => ctx.run("note.take", { price: third() })), "decimal.rounding_needed", "note.take", {}],
    [
      await outcomeOf((ctx) => ctx.later(tell.definition, { price: third() })),
      "decimal.rounding_needed",
      "note.add",
      {},
    ],
    [await outcomeOf(() => eur("1").plus({ amount: "1", currency: "USD" })), "money.currency_mismatch", "note.add", {}],
    // With `runsAs`, the role may read a field that whoever asked may not.
    [await outcomeOf(() => {}, {}, asCaller), "decimal.rounding_needed", "note.add", { fields: ["fee"] }],
    [await outcomeOf(() => {}, asRole, asCaller), "decimal.rounding_needed", "note.add", {}],
  ];
  for (const [index, [one, code, action, more]] of cases.entries()) {
    assert.ok(!one.answer.ok, String(index));
    const { message, request, ...told } = one.answer;
    assert.deepEqual(told, { ok: false, code, action, ...more }, String(index));
    assert.match(message, new RegExp(`^${action} calculated .*Nothing was saved\\.`, "u"));
    assert.doesNotMatch(message, /0\.333|USD|EUR/u);
    assert.deepEqual([one.app.data.saved, one.app.data.jobs, typeof request], [[], [], "string"], String(index));
    assert.ok(
      one.app.reports.some(({ error }) => error instanceof AmountError),
      String(index),
    );
  }
});
