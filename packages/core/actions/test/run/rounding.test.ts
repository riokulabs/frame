// Code rounds and divides by the names in its own definition, and by nothing else.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import {
  type ActionContext,
  Decimal,
  defineAction,
  Money,
  type RoundingCode,
  service,
  serviceKind,
  string,
} from "@unpublished/contracts";
import { hook } from "../support/before-hooks.ts";
import { appOf, codeOf } from "../support/runner.ts";

const exact = Decimal.from("1.23456");
const to = (digits: number) => ({ price: { digits, rule: "half away from zero" } }) as const;
type Loose = RoundingCode<string>;

const pricing = service("pricing", { rounds: to(1) }, ({ round }) => ({
  of: (value: Decimal) => String(round(value, "price")),
  byName: (name: string) => (round as Loose["round"])(exact, name),
}));
const services = serviceKind.prepare(
  [{ kind: "service", name: "pricing", owner: "app", file: "services/pricing.ts", definition: pricing }],
  undefined,
);
const inner = defineAction("note.inner", {
  ...{ summary: "Test", input: {}, output: { text: string() }, risk: "low" },
  rounds: { ...to(3), tax: { digits: 0, rule: "toward zero" } },
  async run(ctx) {
    await nextTurn();
    return { text: String(ctx.round(exact, "price")) };
  },
});
/** `note.add` with this code. It saves a note first, so that a test sees whether that was undone. */
function appWith(run: (ctx: ActionContext) => unknown, hooks: readonly ReturnType<typeof hook>[] = []) {
  const add = defineAction("note.add", {
    ...{ summary: "Test", input: {}, output: { text: string() }, risk: "low", writes: ["note"], calls: ["note.inner"] },
    rounds: to(2),
    async run(ctx) {
      await ctx.data["note"]?.create({ title: "before" });
      return { text: String(await run(ctx as unknown as ActionContext)) };
    },
  });
  return appOf({ definitions: [inner, add], more: { hooks, plugins: ["csat"], services } });
}

async function textOf(app: ReturnType<typeof appWith>): Promise<unknown> {
  const answer = await app.run("note.add", {});
  assert.ok(answer.ok, JSON.stringify(answer));
  return answer.output["text"];
}

test("(S) an action, one that it calls, a service and a hook of a plugin each round by their own name, also at the same time", async () => {
  const ofHook: string[] = [];
  const rounds = hook("csat.a", (ctx) => void ofHook.push(String((ctx as Loose).round(exact, "price"))), {
    rounds: to(0),
  });
  const code = async (ctx: ActionContext) => {
    const before = (ctx as Loose).round(exact, "price");
    const { text } = await ctx.run("note.inner", {});
    return [before, text, ctx.use(pricing).of(exact), (ctx as Loose).divide(exact, 2, "price")].join(" ");
  };
  const app = appWith(code, [rounds]);
  const texts = await Promise.all([textOf(app), textOf(app)]);
  assert.deepEqual(texts, ["1.23 1.235 1.2 0.62", "1.23 1.235 1.2 0.62"]);
  assert.deepEqual(ofHook, ["1", "1"]);
});

test("(S) a name that is not in its own definition is refused and nothing is saved, also if the code catches it", async () => {
  // `tax` belongs to the action that it calls. The others are what every object has, or no name at all.
  for (const name of ["tax", "constructor", "toString", "__proto__", "", undefined]) {
    for (const by of [
      (ctx: ActionContext) => (ctx as Loose).round(exact, name as string),
      (ctx: ActionContext) => (ctx as Loose).divide(exact, 2, name as string),
      (ctx: ActionContext) => ctx.use(pricing).byName(name as string),
    ]) {
      const app = appWith((ctx) => {
        try {
          return by(ctx);
        } catch {
          return "caught";
        }
      });
      assert.equal(codeOf(await app.run("note.add", {})), "action.undeclared", `${name} ${by}`);
      assert.deepEqual(app.data.saved, []);
    }
  }
  const app = appWith((ctx) => ctx.use(pricing).byName("tax"));
  await app.run("note.add", {});
  const [{ error } = assert.fail()] = app.reports;
  const text = 'The service pricing rounds by "tax", and its definition does not say so. Add it to rounds.';
  assert.equal(error instanceof Error && error.message, text);

  // A hook fails as with each other mistake in it, and an optional one is passed over.
  const wrong = (more: object) => hook("csat.a", (ctx) => void (ctx as Loose).round(exact, "price"), more);
  assert.equal(codeOf(await appWith(() => "", [wrong({})]).run("note.add", {})), "action.hook_failed");
  assert.equal((await appWith(() => "", [wrong({ optional: true })]).run("note.add", {})).ok, true);
});

test("(S) what is no Decimal and no Money is not rounded, and nothing of it runs", async () => {
  const looksLikeIt = {
    currency: "EUR",
    get amount() {
      return assert.fail("a getter was run");
    },
  };
  for (const work of [
    ...["1.5", 1.5, null, looksLikeIt].map((value) => (ctx: Loose) => ctx.round(value as never, "price")),
    (ctx: Loose) => ctx.divide(exact, 0, "price"),
  ]) {
    const app = appWith((ctx) => work(ctx as Loose));
    assert.deepEqual([codeOf(await app.run("note.add", {})), app.data.saved], ["action.failed", []], String(work));
    assert.ok(!String(app.reports[0]?.error).includes("a getter was run"));
  }
  const fee = Money.from({ amount: "10", currency: "EUR" });
  const app = appWith((ctx) => JSON.stringify((ctx as Loose).divide(fee, 3, "price")));
  assert.equal(await textOf(app), '{"amount":"3.33","currency":"EUR"}');
});
