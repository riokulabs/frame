// A misspelled name of the input throws, and the input is otherwise like any object (RFC 23 rule 54, RFC 14 rule 49).
import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import { type ActionContext, defineAction, id, money, string } from "@unpublished/contracts";
import { type Code, hook, open, there } from "../support/before-hooks.ts";
import { type AppOptions, appOf, codeOf } from "../support/runner.ts";

type Input = Readonly<Record<string, unknown>>;
type Run = (ctx: ActionContext, input: Input) => unknown;
const sent = { title: "a", cost: { amount: "5", currency: "EUR" } };

/** An action with these names, and what became of it. `run` is loose, like the code of an app in JavaScript. */
async function outcomeOf(run: Run, more: object = {}, options: AppOptions = {}, input: unknown = sent) {
  const add = defineAction("note.add", {
    ...{ summary: "Test", output: {}, risk: "low", writes: ["note"], calls: ["note.create", "note.inner"], ...more },
    input: { title: string(), cost: money(), about: id("note") },
    run: async (ctx, given) => {
      await ctx.data("note").create({ title: "saved" });
      await run(ctx, given as Input);
      return {};
    },
  });
  const inner = defineAction("note.inner", {
    ...{ summary: "Test", output: {}, risk: "low", writes: ["note"] },
    input: { title: string(), cost: money(), about: id("note") },
    run: async (ctx, { title }) => {
      await ctx.data("note").create({ title: `inner ${title}` });
      return {};
    },
  });
  const app = appOf({ definitions: [add, inner], there, ...options });
  const answer = await app.run("note.add", input);
  const titles = app.data.saved.flatMap(({ records }) => records.map((one) => one["title"]));
  const texts = app.reports.map(({ hook: of, error }) => [of, error instanceof Error && error.message]);
  return { answer, code: codeOf(answer), titles, texts };
}
const text = 'The input of note.add has no "emial". These are its fields: "title", "cost", "about".';
const read: Run = (_, input) => input["emial"];

test("(S) rule 54: a misspelled name ends the action, only the report names it, and nothing is saved", async () => {
  const { answer, titles, texts } = await outcomeOf(read);
  assert.deepEqual([titles, texts], [[], [[undefined, text]]]);
  assert.equal(codeOf(answer), "action.failed");
  assert.doesNotMatch(JSON.stringify(answer), /emial|title|fields/);
});

test("rule 54: the input of a hook and of a called action know their names as well", async () => {
  const reading: Code = (_, { input }) => void (input as Input)["emial"];
  const failed = await outcomeOf(() => {}, {}, { more: { hooks: [hook("app.a", reading)] } });
  assert.deepEqual([failed.code, failed.titles, failed.texts], ["action.hook_failed", [], [["app.a", text]]]);
  const called = defineAction("note.outer", {
    ...{ summary: "Test", input: {}, output: {}, risk: "low", calls: ["note.wrong"] },
    run: async (ctx) => {
      await ctx.run("note.wrong", {});
      return {};
    },
  });
  const wrong = defineAction("note.wrong", {
    ...{ summary: "Test", input: {}, output: {}, risk: "low" },
    run: async (_, input) => {
      read({} as ActionContext, input);
      return {};
    },
  });
  const app = appOf({ definitions: [called, wrong] });
  assert.equal(codeOf(await app.run("note.outer", {})), "action.failed");
  const [report] = app.reports;
  assert.equal(
    report?.error instanceof Error && report.error.message,
    'The input of note.wrong has no "emial". It has no fields.',
  );
});

test("(S) RFC 14 rule 49: a misspelled name in the function for the risk forbids the action", async () => {
  const says = (what: string) =>
    `The function for the risk of note.add read ${what}, which is not there, so nobody may do this.`;
  const cases: [risk: (of: { input: Input }) => unknown, text: string][] = [
    [({ input }) => (input["emial"] === "all" ? "forbidden" : "low"), says('"emial"')],
    [(of) => ((of as unknown as Input)["title"] === "all" ? "forbidden" : "low"), says('"title"')],
  ];
  for (const [risk, expected] of cases) {
    const { answer, titles, texts } = await outcomeOf(() => {}, { risk });
    assert.deepEqual([codeOf(answer), titles, texts], ["action.forbidden", [], [[undefined, expected]]]);
    assert.doesNotMatch(JSON.stringify(answer), /emial|title/);
  }
  assert.equal(
    (await outcomeOf(() => {}, { risk: ({ input }: { input: Input }) => input["about"] ?? "low" })).titles[0],
    "saved",
  );
});

test("rule 54: a field that was left out is undefined, and what JavaScript reads by itself does not throw", async () => {
  let isDone = false;
  const { answer } = await outcomeOf(async (_, input) => {
    assert.deepEqual([input["about"], input["title"]], [undefined, "a"]);
    assert.equal(await Promise.resolve(input), input);
    assert.deepEqual([`${input}`, input.valueOf() === input], ["[object Object]", true]);
    assert.deepEqual(
      [input["then"], input["toJSON"], Reflect.get(input, Symbol.iterator)],
      [undefined, undefined, undefined],
    );
    assert.deepEqual(["emial" in input, Object.hasOwn(input, "title"), input instanceof Object], [false, true, true]);
    assert.match(inspect(input), /title: 'a'/);
    isDone = true;
  });
  assert.deepEqual([answer.ok, isDone], [true, true]);
});

test("rule 54: copies are the same as those of a plain object, and code may change its input", async () => {
  let isDone = false;
  await outcomeOf((_, input) => {
    const { title, ...others } = input;
    assert.deepEqual([{ ...input }, structuredClone(input), title, others], [sent, sent, "a", { cost: sent.cost }]);
    assert.equal(JSON.stringify(input), '{"title":"a","cost":{"amount":"5","currency":"EUR"}}');
    assert.deepEqual([Object.keys(input), Object.entries(input)], [["title", "cost"], Object.entries(sent)]);
    const names: string[] = [];
    for (const name in input) {
      names.push(name);
    }
    assert.deepEqual(names, ["title", "cost"]);
    // The rule speaks of the names of the action, not of those within a value.
    assert.equal((input["cost"] as Input)["amuont"], undefined);
    Object.assign(input, { title: "b", emial: "c" });
    assert.deepEqual([input["title"], input["emial"]], ["b", "c"]);
    isDone = true;
  });
  assert.equal(isDone, true);
});

test("rule 54: ctx.run and ctx.data take the input as it is, whole and in part", async () => {
  const onlyTitle = { title: "a" };
  const { titles, texts } = await outcomeOf(
    async (ctx, input) => {
      await ctx.run("note.inner", input);
      await ctx.run("note.inner", { ...input, title: input["title"] });
      await ctx.run("note.create", input);
      await ctx.data("note").create(input as never);
      await ctx.data("note").update(open, input as never, { version: 1 });
    },
    {},
    {},
    onlyTitle,
  );
  assert.deepEqual([titles, texts], [["saved", "inner a", "inner a", "a", "a", "a"], []]);
  const cost: Run = (ctx, input) => ctx.run("note.inner", { cost: input["cost"], title: "part" });
  assert.deepEqual((await outcomeOf(cost)).titles, ["saved", "inner part"]);
  const back: Code = (_, { input }) => ({ input });
  assert.deepEqual((await outcomeOf(() => {}, {}, { more: { hooks: [hook("app.a", back)] } })).titles, ["saved"]);
});

test("(S) rule 54: no input and no code of an action changes an object of all others", async () => {
  for (const name of ["__proto__", "constructor", "prototype"]) {
    const input: unknown = JSON.parse(`{ "title": "a", "${name}": { "emial": "x" } }`);
    assert.equal((await outcomeOf(() => {}, {}, {}, input)).code, "input.invalid", name);
  }
  const changes: Run = (_, input) => {
    Object.getPrototypeOf(input)["emial"] = "x";
  };
  assert.equal((await outcomeOf(changes)).code, "action.failed");
  assert.equal((await outcomeOf(read)).code, "action.failed");
  assert.equal(Reflect.get({}, "emial"), undefined);
});
