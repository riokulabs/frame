// What a before hook can do, how long, and which errors are its own (RFC 23 rules 10, 20, 24, 25 and 31).
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import type { ActionContext } from "@unpublished/contracts";
import { DataError } from "@unpublished/data";
import { type Code, hidden, hook, open, outcomeOf, sent, shows, there } from "../support/before-hooks.ts";
import { onlyFails } from "../support/memory-data.ts";
import { appOf } from "../support/runner.ts";

test.afterEach(() => mock.restoreAll());

test("rule 20: a before hook only reads, and what it cannot do says so", async () => {
  const only = (what: string) => `app.a is a before hook, which only reads. It cannot use ${what}.`;
  const cases: Readonly<Record<string, [Code, string]>> = {
    create: [(ctx) => ctx.data("note").create({ title: "x" }), only('ctx.data("note").create')],
    update: [(ctx) => ctx.data("note").update(open, { title: "x" }), only('ctx.data("note").update')],
    add: [(ctx) => ctx.data("note").add(open, {}), only('ctx.data("note").add')],
    run: [(ctx) => ctx.run("note.create", { title: "x" }), only("ctx.run")],
    emit: [(ctx) => ctx.emit("note.sent", open), only("ctx.emit")],
    use: [(ctx) => ctx.use("clock" as never), "The framework cannot do this yet: ctx.use."],
    unknown: [
      (ctx) => ctx.data("nota"),
      'There is no collection "nota". These are the collections: "core.member", "csat.survey", "note", "task".',
    ],
  };
  for (const [what, [run, text]] of Object.entries(cases)) {
    const failed = await outcomeOf([hook("app.a", async (ctx, call) => void (await run(ctx, call)))]);
    assert.deepEqual([failed.code, failed.titles], ["action.hook_failed", []], what);
    assert.equal(failed.reports[0]?.[1], text);
    const passed = await outcomeOf([
      hook("app.a", async (ctx, call) => void (await run(ctx, call)), { optional: true }),
    ]);
    assert.deepEqual([passed.titles, passed.reports], [["a"], [["app.a", text]]], what);
  }
  const reads = hook("app.a", async (ctx) => ({
    input: { ...sent, title: `${(await ctx.data("note").get(open)).title} ${ctx.now}` },
  }));
  const finds = hook("app.a", async (ctx) => {
    const { find, findOne, exists } = ctx.data("note");
    const { records } = await find({});
    const title = [records.length, (await findOne({ id: open }))?.["title"], await exists({ id: hidden })].join(" ");
    return { input: { ...sent, title } };
  });
  assert.deepEqual((await outcomeOf([finds])).titles, ["1 title of 1 false"]);
  const now = () => new Date("2026-12-23T09:00:00.000Z");
  assert.deepEqual((await outcomeOf([reads], { more: { now } })).titles, ["title of 1 2026-12-23T09:00:00.000Z"]);
});

test("rule 24: a hook has 2 seconds, and what it does later has no effect", async () => {
  for (const optional of [false, true]) {
    const limits = new Map<number, AbortController>();
    mock.method(AbortSignal, "timeout", (ms: number) => {
      const time = new AbortController();
      limits.set(ms, time);
      return time.signal;
    });
    let late: Promise<unknown> | undefined;
    const slow = hook(
      "app.a",
      async (ctx) => {
        await nextTurn();
        limits.get(2_000)?.abort(new DOMException("The time is over.", "TimeoutError"));
        await nextTurn();
        late = ctx.data("note").get(open);
        return { input: { ...sent, title: "late" } };
      },
      { optional },
    );
    const { answer, titles, app } = await outcomeOf([slow]);
    await nextTurn();
    assert.deepEqual([[...limits.keys()], late instanceof Promise], [[5_000, 2_000], true]);
    assert.deepEqual(titles, optional ? ["a"] : []);
    assert.equal("ok" in answer && answer.ok, optional);
    const texts = app.reports.map(({ hook: of, error }) => [of, error instanceof Error && error.message]);
    assert.deepEqual(texts, [
      ["app.a", "app.a took longer than 2 seconds."],
      ["app.a", "app.a has ended, so its ctx is closed. Write await before each call."],
      ["app.a", "app.a has ended, so its ctx is closed. Write await before each call."], // `data`, and then `get`.
    ]);
  }
});

test("rule 24: before the transaction, an optional hook out of time is passed over also while it still reads", async () => {
  const time = new AbortController();
  mock.method(AbortSignal, "timeout", (ms: number) => (ms === 2_000 ? time.signal : new AbortController().signal));
  const { data } = appOf({ there, shows });
  const read: typeof data.read = () => () => ({ ...onlyFails, get: () => new Promise(() => {}) });
  const reads: Code = async (ctx) => {
    const reading = ctx.data("note").get(open);
    time.abort(new DOMException("The time is over.", "TimeoutError"));
    await reading;
  };
  const more = { data: { ...data, read, missing: async () => [] } };
  const { answer, reports } = await outcomeOf([hook("app.a", reads, { optional: true })], { more });
  assert.deepEqual(["ok" in answer && answer.ok, data.saved.length], [true, 1]);
  assert.deepEqual(reports, [["app.a", "app.a took longer than 2 seconds."]]);
});

test("rule 10: the 5 seconds of the action also end a hook, and then it is no fault of the hook", async () => {
  const time = new AbortController();
  mock.method(AbortSignal, "timeout", (ms: number) => (ms === 5_000 ? time.signal : new AbortController().signal));
  const never = hook(
    "app.a",
    () => {
      time.abort(new Error("over"));
      return new Promise(() => {});
    },
    { optional: true },
  );
  const { code, reports } = await outcomeOf([never]);
  assert.deepEqual([code, reports], ["action.too_slow", []]);
});

test("rules 25 and 31: the database is no fault of a hook, and a forgotten await is one of the action", async () => {
  const lost = Object.assign(new Error("gone"), { code: "database.unavailable" });
  const { data } = appOf();
  const read: typeof data.read = () => () => ({ ...onlyFails, get: () => Promise.reject(lost) });
  const more = { data: { ...data, read, missing: async () => [] } };
  for (const run of [
    async (ctx: ActionContext) => void (await ctx.data("note").get(open)),
    async (ctx: ActionContext) =>
      void (await ctx
        .data("note")
        .get(open)
        .catch(() => {})),
  ]) {
    assert.equal((await outcomeOf([hook("app.a", run, { optional: true })], { more })).code, "workspace.unavailable");
  }
  const forgets = hook("app.a", async (ctx) => void ctx.data("note").get(open), { optional: true });
  const { code, reports, titles } = await outcomeOf([forgets]);
  const text = 'app.a ended while a call of ctx still ran: ctx.data("note").get. Write await before each call.';
  assert.deepEqual([code, reports, titles], ["action.failed", [["app.a", text]], []]);
  const notThere = hook("app.a", async (ctx) => void (await ctx.data("note").get(hidden)));
  const failed = await outcomeOf([notThere]);
  assert.deepEqual([failed.code, failed.app.reports[0]?.error instanceof DataError], ["action.hook_failed", true]);
});
