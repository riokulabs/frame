// The hooks before an action that another one calls, in its transaction (RFC 23 rules 14, 23, 29, 32 and 33).
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { type ActionContext, allow, defineAction, id, string } from "@unpublished/contracts";
import { type Code, hidden, hook, open, other, shows, there } from "../support/before-hooks.ts";
import { collision } from "../support/memory-data.ts";
import { type AppOptions, appOf, codeOf } from "../support/runner.ts";

const inner = defineAction("note.inner", {
  ...{ summary: "Test", output: {}, risk: "low", writes: ["note"] },
  input: { title: string(), from: id("note") },
  async run(ctx, { title }) {
    await ctx.data("note").create({ title: title ?? "none" });
    return {};
  },
});
type Calls = (ctx: ActionContext) => Promise<unknown>;
const calling: Calls = (ctx) => ctx.run("note.inner", { title: "a" });
const outer = (run: Calls, more: object = {}) =>
  defineAction("note.outer", {
    ...{ summary: "Test", input: {}, output: {}, risk: "low", calls: ["note.inner"], writes: ["note"], ...more },
    run: async (ctx) => {
      await run(ctx);
      return {};
    },
  });

/** `run` is a hook on the action that is called. */
async function outcomeOf(
  run: Code,
  { by = calling, optional = false, ...options }: AppOptions & { by?: Calls; optional?: boolean } = {},
) {
  const hooks = [hook("app.a", run, { on: "note.inner", optional })];
  const app = appOf({ definitions: [outer(by), inner], there, shows, more: { hooks }, ...options });
  const answer = await app.run("note.outer", {});
  const titles = app.data.saved.flatMap(({ records }) => records.map((one) => one["title"]));
  const texts = app.reports.map(({ action, hook: of, error }) => [action, of, error instanceof Error && error.message]);
  return { answer, code: codeOf(answer), titles, texts, app };
}

test("rule 23: a hook of a called action refuses the whole action, also if the code that called catches it", async () => {
  const hides: Calls = async (ctx) => {
    await ctx.data("note").create({ title: "first" });
    await calling(ctx).catch(() => {});
  };
  const refusal = { ok: false, code: "action.refused", message: "Not today.", hook: "app.a", action: "note.inner" };
  // The message was written for whoever asks, so a role of the code that called does not hide it.
  for (const more of [{}, { runsAs: "later" }]) {
    const definitions = [outer(hides, more), inner];
    const { answer, titles, texts } = await outcomeOf((_, { refuse }) => refuse("Not today."), {
      definitions,
      later: [allow("note.inner"), allow("note.create")],
    });
    assert.deepEqual([answer, titles, texts], [refusal, [], []]);
  }
});

test("rules 20, 21 and 24: a hook changes the input of a called action, and fails like any other", async () => {
  const changing: Code = (_, { input }) => ({ input: { ...input, title: "b", from: other } });
  assert.deepEqual((await outcomeOf(changing)).titles, ["b"]);
  const bringing: Code = (_, { input }) => ({ input: { ...input, from: hidden } });
  const text = "app.a brought in a record that it may not read: from.";
  const failed = await outcomeOf(bringing);
  assert.deepEqual(
    [failed.code, failed.titles, failed.texts],
    ["action.hook_failed", [], [["note.inner", "app.a", text]]],
  );
  const passed = await outcomeOf(bringing, { optional: true });
  assert.deepEqual([passed.titles, passed.texts], [["a"], [["note.inner", "app.a", text]]]);
});

test("(S) rule 7: the risk of a called action is worked out for the input that its hooks left", async () => {
  const risk = ({ input }: { input: { title?: string } }) => (input.title === "all" ? "forbidden" : "low");
  const [changed, first] = ["all", "a"].map((title) => (): object => ({ input: { title } }));
  const definitions = [outer(calling), { ...inner, risk } as typeof inner];
  const refusedNow = await outcomeOf(changed as Code, { definitions });
  assert.deepEqual([refusedNow.code, refusedNow.titles], ["action.forbidden", []]);
  const all = [outer((ctx) => ctx.run("note.inner", { title: "all" })), { ...inner, risk } as typeof inner];
  assert.deepEqual((await outcomeOf(first as Code, { definitions: all })).titles, ["a"]);
});

test("rule 32: a hook of a called action sees what the transaction made", async () => {
  let made = "";
  const by: Calls = async (ctx) => {
    made = (await ctx.data("note").create({ title: "just made" })).id;
    await calling(ctx);
  };
  const reading: Code = async (ctx) => ({ input: { title: `after ${(await ctx.data("note").get(made))["title"]}` } });
  assert.deepEqual((await outcomeOf(reading, { by })).titles, ["just made", "after just made"]);
});

test("(S) rule 14: no hook of a called action runs for a record that is hidden from the bearers of the caller", async () => {
  let runs = 0;
  const count = () => {
    runs += 1;
  };
  for (const from of [hidden, open]) {
    await outcomeOf(count, { by: (ctx) => ctx.run("note.inner", { from }) });
  }
  assert.equal(runs, 1); // Only for the open one.
});

test("rule 33: after a collision a hook runs again only if its input is another one, and its change stays", async () => {
  for (const isSame of [true, false]) {
    let runs = 0;
    let tried = 0;
    const by: Calls = async (ctx) => {
      tried += 1;
      const title = isSame ? "a" : `a${tried}`;
      await ctx.run("note.inner", { title });
      await ctx.run("note.inner", { title });
    };
    const counting: Code = (_, { input }) => {
      runs += 1;
      return { input: { title: `${input["title"]} of ${runs}` } };
    };
    const { titles } = await outcomeOf(counting, { by, collisions: 1 });
    assert.deepEqual([tried, runs, titles], isSame ? [2, 2, ["a of 1", "a of 2"]] : [2, 4, ["a2 of 3", "a2 of 4"]]);
  }
});

test("(S) rule 33: what a hook made with the rights of a role is not given to a call with those of a person", async () => {
  const asRole = defineAction("note.robot", {
    ...{ summary: "Test", input: {}, output: {}, risk: "low", calls: ["note.inner"], runsAs: "later" },
    run: async (ctx) => {
      await calling(ctx);
      return {};
    },
  });
  let tried = 0;
  const by: Calls = async (ctx) => {
    tried += 1;
    const calls = [() => ctx.run("note.robot", {}), () => calling(ctx)];
    for (const call of tried === 1 ? calls : calls.reverse()) {
      await call();
    }
  };
  let runs = 0;
  const copying: Code = async (ctx) => {
    runs += 1;
    const found = await ctx
      .data("note")
      .get(hidden)
      .catch(() => ({ title: "not for Ana" }));
    return { input: { title: found["title"] } };
  };
  const { titles } = await outcomeOf(copying, {
    ...{ by, collisions: 1, later: [allow("note.inner"), allow("note.create")] },
    definitions: [outer(by, { calls: ["note.inner", "note.robot"] }), asRole, inner],
  });
  // Ana's own call comes first in the second try.
  assert.deepEqual([tried, runs, titles], [2, 2, ["not for Ana", "title of 2"]]);
});

test("rules 21 and 33: in the next try, an ID that a hook brought in has to be readable again, optional or not", async () => {
  let looks = 0;
  const holds: NonNullable<AppOptions["holds"]> = ({ id: note }) => {
    looks += note === other ? 1 : 0;
    return note !== other || looks < 2;
  };
  const bringing: Code = (_, { input }) => ({ input: { ...input, from: other } });
  const { code, titles } = await outcomeOf(bringing, { holds, collisions: 1, optional: true });
  assert.deepEqual([code, titles, looks], ["action.hook_failed", [], 2]);
});

test("rule 24: an optional hook out of time is passed over, but not while its read still runs in the transaction", async (t) => {
  t.after(() => mock.restoreAll());
  for (const isReading of [true, false]) {
    const limits = new Map<number, AbortController>();
    mock.method(AbortSignal, "timeout", (ms: number) => {
      const time = new AbortController();
      limits.set(ms, time);
      return time.signal;
    });
    const waits = Promise.withResolvers<never>();
    const slow: Code = async (ctx) => {
      const read = ctx.data("note").get(open);
      await (isReading ? undefined : read);
      limits.get(2_000)?.abort(new DOMException("The time is over.", "TimeoutError"));
      await (isReading ? read : waits.promise);
    };
    const { data } = appOf({ there, shows });
    const attempt: typeof data.attempt = (workspaceId, work, signal) =>
      data.attempt(
        workspaceId,
        (one) =>
          work({
            ...one,
            begin: (head) => {
              const save = one.begin(head);
              const get = () => waits.promise;
              const part: typeof save.part = (about, bearers) =>
                about.name === "note.inner" && isReading && !limits.get(2_000)?.signal.aborted
                  ? { ...save.part(about, bearers), data: (name) => ({ ...save.part(about, bearers).data(name), get }) }
                  : save.part(about, bearers);
              return { ...save, part };
            },
          }),
        signal,
      );
    const hooks = [hook("app.a", slow, { on: "note.inner", optional: true })];
    const { answer, code, texts } = await outcomeOf(slow, { more: { hooks, data: { ...data, attempt } } });
    await nextTurn();
    assert.equal(isReading ? code : "ok" in answer && answer.ok, isReading ? "action.hook_failed" : true);
    assert.equal(data.saved.length, isReading ? 0 : 1);
    assert.deepEqual(texts, [["note.inner", "app.a", "app.a took longer than 2 seconds."]]);
  }
});

test("rule 25: a collision in a hook leads to another try, also if the hook caught it or is optional", async () => {
  let reads = 0;
  const shown: NonNullable<AppOptions["shows"]> = () => {
    reads += 1;
    if (reads === 1) {
      throw collision();
    }
    return true;
  };
  const catching: Code = async (ctx) =>
    void (await ctx
      .data("note")
      .get(open)
      .catch(() => {}));
  const { titles, texts, app } = await outcomeOf(catching, { shows: shown, optional: true });
  assert.deepEqual([titles, texts, app.data.begun], [["a"], [], 2]);
});
