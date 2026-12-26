// What an action may state, as the compiler sees it. When a line below `@ts-expect-error` begins to compile, the type
// check fails.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type ActionDefinition,
  choice,
  Decimal,
  defineAction,
  defineHook,
  flag,
  id,
  integer,
  period,
  service,
  state,
  target,
  text,
} from "@unpublished/contracts";

const usual = { summary: "Test", input: {}, output: {}, risk: "low" } as const;

test("S-022.2 the types of the input and the output follow the definition", () => {
  const reply: ActionDefinition = defineAction("ticket.reply", {
    summary: "Add a reply to a ticket",
    input: {
      ...{ ticket: target("ticket"), body: text({ required: true }), internal: flag(), score: integer() },
      ...{ level: choice({ options: ["low"], default: "low" }), span: period({ required: true }) },
    },
    output: { message: id("message", { required: true }), status: state("ticket.status") },
    risk: ({ input }) => (input.internal ? "low" : "risky"),
    async run(_ctx, input) {
      const filled: [string, string, boolean, string, string | null] = [
        ...([input.ticket, input.body, input.internal, input.level] as const),
        input.span.end,
      ];
      const score: number | undefined = input.score;
      // @ts-expect-error: it may be absent.
      const always: number = input.score;
      // @ts-expect-error: no such field.
      const unknown = input.colour;
      return { message: `${filled.length} ${score} ${always} ${unknown}` };
    },
  });
  const close = defineAction("ticket.close", { ...usual, run: async () => ({}) });
  const list: ActionDefinition[] = [reply, close];
  assert.deepEqual(
    list.map(({ name }) => name),
    ["ticket.reply", "ticket.close"],
  );
});

test("code rounds only by the names in its own definition", () => {
  const rounds = { price: { digits: 2, rule: "half to even" } } as const;
  const one = Decimal.from("1");
  const definitions = [
    defineAction("a.b", { ...usual, rounds, run: async (ctx) => ({ a: ctx.round(one, "price") }) }),
    // @ts-expect-error: `tax` is not in `rounds`.
    defineAction("a.b", { ...usual, rounds, run: async (ctx) => ({ a: ctx.round(one, "tax") }) }),
    // @ts-expect-error: without `rounds`, there is no name.
    defineAction("a.b", { ...usual, run: async (ctx) => ({ a: ctx.round(one, "price") }) }),
    // @ts-expect-error: the same in a hook.
    defineHook("app.a", { on: "a.b", at: "before", rounds, run: async (ctx) => void ctx.divide(one, 3, "tax") }),
    // @ts-expect-error: the same in a service.
    service("a", { rounds }, ({ round }) => ({ go: () => round(one, "tax") })),
    // @ts-expect-error: a service without `rounds`.
    service("a", ({ round }) => ({ go: () => round(one, "price") })),
    // @ts-expect-error: there is no such rule.
    defineAction("a.b", { ...usual, rounds: { price: { digits: 2, rule: "up" } }, run: async () => ({}) }),
  ];
  assert.equal(definitions.length, 7);
});

test("S-022.2 what does not fit the definition does not compile", () => {
  const output = { message: id("message", { required: true }) };
  const definitions = [
    // @ts-expect-error: the output is a text.
    defineAction("a.b", { ...usual, output, run: async () => ({ message: 5 }) }),
    // @ts-expect-error: the output is missing.
    defineAction("a.b", { ...usual, output, run: async () => ({}) }),
    // @ts-expect-error: a risk is known at once.
    defineAction("a.b", { ...usual, risk: async () => "low", run: async () => ({}) }),
    // @ts-expect-error: there is no such level.
    defineAction("a.b", { ...usual, risk: "high", run: async () => ({}) }),
    // @ts-expect-error: no summary.
    defineAction("a.b", { input: {}, output: {}, risk: "low", run: async () => ({}) }),
    // @ts-expect-error: a default of another type.
    defineAction("a.b", { ...usual, input: { a: integer({ default: "5" }) }, run: async () => ({}) }),
  ];
  assert.equal(definitions.length, 6);
});
