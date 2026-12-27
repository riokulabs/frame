// An action calls another one (RFC 23 rules 5, 14, 29 and 32).
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { type ActionContext, allow, defineAction, id, refuse, string } from "@unpublished/contracts";
import { RaisedDataError } from "@unpublished/data";
import type { MemoryOptions } from "../support/memory-data.ts";
import { type AppOptions, appOf } from "../support/runner.ts";

type Code = (ctx: ActionContext, input: { title: string; note: string }) => Promise<unknown>;
const actionOf = (name: string, run: Code, more: object = {}) =>
  defineAction(name, {
    ...{ summary: "Test", input: {}, output: {}, risk: "low", writes: ["note"], ...more },
    run: run as never,
  });
/** `note.outer` calls `note.inner`, and hides its error if there is one. */
const outer = (run: Code = async (ctx) => void (await ctx.run("note.inner", {})), more: object = {}) =>
  actionOf("note.outer", run, { calls: ["note.inner"], ...more });
const hiding = outer(async (ctx) => {
  await ctx.data.note.create({ title: "of the caller" });
  await ctx.run("note.inner", {}).catch(() => {});
  return {};
});

const [open, hidden] = ["0197f0c2-0000-7000-8000-0000000000a1", "0197f0c2-0000-7000-8000-0000000000a2"];
const there = [open, hidden].map((note) => ({ collection: "note", id: note, title: "old" }));
const onlyOpen: MemoryOptions = { names: [], there, holds: ({ id: note }) => note !== hidden };

/** Code that counts how often it ran. */
function counter() {
  const runs = {
    sum: 0,
    count: async () => {
      runs.sum += 1;
    },
  };
  return runs;
}

/** Ana runs `note.outer`. */
async function answerOf(definitions: AppOptions["definitions"], options: Omit<AppOptions, "definitions"> = {}) {
  const app = appOf({ ...options, ...(definitions && { definitions }) });
  const answer = await app.run("note.outer", {});
  const texts = app.reports.map(({ action, error }) => [action, error instanceof Error ? error.message : error]);
  return { app, answer, texts };
}
const nothingSaved = { ok: false } as const;
const numbered = (code: string, answer: object) => ({ code, request: "request" in answer ? answer.request : "none" });

test("both are saved in one transaction, and the code gets the output of the other", async () => {
  const outputs: unknown[] = [];
  const { app, answer } = await answerOf([
    outer(
      async (ctx) => {
        await ctx.data.note.create({ title: "first" });
        outputs.push(await ctx.run("note.inner", { title: "second" }));
        outputs.push(await ctx.run("note.create", { title: "third" }));
        return {};
      },
      { calls: ["note.inner", "note.create"] },
    ),
    actionOf(
      "note.inner",
      async (ctx, { title }) => {
        const { id: note } = await ctx.data.note.create({ title });
        return { note, said: "done" };
      },
      { input: { title: string() }, output: { note: id("note"), said: string() } },
    ),
  ]);
  assert.deepEqual(answer, { ok: true, output: {}, hidden: false, repeated: false });
  assert.equal(app.data.begun, 1);
  assert.equal(app.data.saved.length, 1);
  const { records = [], head } = app.data.saved[0] ?? {};
  assert.equal(head?.action, "note.outer");
  assert.deepEqual(
    records.map(({ title }) => title),
    ["first", "second", "third"],
  );
  assert.deepEqual(outputs, [
    { note: records[1]?.id, said: "done" },
    { id: records[2]?.id, version: 1 },
  ]);
});

test("nothing of either is saved when the caller fails after the other one worked", async () => {
  const failing = outer(async (ctx) => {
    await ctx.run("note.inner", {});
    throw new Error("later");
  });
  const inner = actionOf("note.inner", async (ctx) => void (await ctx.data.note.create({ title: "a" })));
  const { app, answer, texts } = await answerOf([failing, inner]);
  assert.partialDeepStrictEqual(answer, nothingSaved);
  assert.deepEqual([app.data.saved, texts], [[], [["note.outer", "later"]]]);
});

test("S-051.1: the error of the other one fails the whole, also when the caller caught it", async () => {
  const cases: [run: Code, expected: object, reported: unknown[]][] = [
    [async () => Promise.reject(new Error("broken")), { code: "action.failed" }, [["note.inner", "broken"]]],
    [
      async (ctx) => void (await ctx.data.task.create({ title: "a" })),
      { code: "action.undeclared", action: "note.inner" },
      [["note.inner", 'note.inner writes task, and its definition does not say so. Add "task" to writes.']],
    ],
    [
      async (ctx) => void (await ctx.data.note.create({ title: "bad" })),
      { code: "access.field_denied", action: "note.inner", message: "Not bad.", fields: ["billing"] },
      [],
    ],
  ];
  const refuse: AppOptions["refuse"] = (_, { title }) =>
    title === "bad" ? new RaisedDataError("access.field_denied", "Not bad.", ["billing"]) : undefined;
  for (const [run, expected, reported] of cases) {
    const { app, answer, texts } = await answerOf([hiding, actionOf("note.inner", run)], { refuse });
    assert.partialDeepStrictEqual(answer, { ...nothingSaved, ...expected });
    assert.deepEqual([app.data.saved, texts], [[], reported]);
  }
});

test("what the code does with an error that it caught changes no answer", async () => {
  const changing = outer(async (ctx) => {
    await ctx.run("note.inner", {}).catch((error) => Object.assign(error.failure, { code: "x", message: "secret" }));
    return {};
  });
  const { answer } = await answerOf([changing, actionOf("note.inner", async () => Promise.reject(new Error("a")))]);
  assert.deepEqual(numbered("action.failed", answer), {
    code: "code" in answer && answer.code,
    request: "request" in answer ? answer.request : 0,
  });
  assert.ok(!JSON.stringify(answer).includes("secret"));
});

test("a collision in the other one leads to another try of the whole", async () => {
  let tries = 0;
  const inner = actionOf("note.inner", async (ctx) => void (await ctx.data.note.create({ title: "a" })));
  const { app, answer } = await answerOf([hiding, inner], {
    refuse: (_, { title }) => {
      tries += title === "a" ? 1 : 0;
      return title === "a" && tries === 1
        ? Object.assign(new Error("collision"), { code: "database.conflict" })
        : undefined;
    },
  });
  assert.equal(answer.ok, true);
  assert.deepEqual([app.data.begun, app.data.saved.length, app.reports], [2, 1, []]);
});

test("(S) S-051.4: whoever has no right to the other one cannot call it through this one", async () => {
  const runs = counter();
  const inner = actionOf("note.inner", runs.count);
  // Ana may run only the first one.
  const roles = { "A ana": ["later"] };
  const later = ["note.outer", "note.create"].map((right) => allow(right));
  const own = await answerOf([hiding, inner], { roles, later });
  const expected = { ok: false, code: "access.denied", action: "note.inner" };
  assert.deepEqual(own.answer, { ...expected, message: "You may not do this." });
  // Here Ana may do both, but the first one has a role that may not (rule 1).
  const ofRole = await answerOf([outer(undefined, { runsAs: "robot" }), inner]);
  assert.deepEqual(ofRole.answer, { ...expected, message: "A part of the action was refused." });
  assert.deepEqual([runs.sum, own.app.data.saved, ofRole.app.data.saved], [0, [], []]);
});

test("(S) a hidden record is refused before the other one runs, and the field is named", async () => {
  const runs = counter();
  const inner = actionOf("note.inner", runs.count, { input: { a: id("note"), b: id("note") } });
  const calling = (a: string, b: string, more = {}) =>
    outer(async (ctx) => void (await ctx.run("note.inner", { a, b })), more);
  const { answer, app } = await answerOf([calling(open, hidden), inner], onlyOpen);
  assert.deepEqual(answer, {
    ...{ ok: false, code: "data.not_found", message: "There is no such record, or you may not see it." },
    ...{ fields: ["b"], action: "note.inner" },
  });
  assert.deepEqual([runs.sum, app.reports], [0, []]);
  assert.equal((await answerOf([calling(open, open), inner], onlyOpen)).answer.ok, true);
  assert.equal(runs.sum, 1);
});

test("(S) the output is cut for the code that called", async () => {
  let got: unknown;
  const inner = actionOf("note.inner", async () => ({ note: hidden, other: open, said: "a" }), {
    ...{ output: { note: id("note"), other: id("note"), said: string() }, runsAs: "robot" },
  });
  const shows: MemoryOptions["shows"] = (readers, { title }) =>
    title !== "secret" || readers.some((reader) => reader.kind === "system");
  const records = [
    { ...there[0], title: "open" },
    { ...there[1], title: "secret" },
  ] as MemoryOptions["there"];
  const app = await answerOf(
    [
      outer(async (ctx) => {
        got = await ctx.run("note.inner", {});
      }),
      inner,
    ],
    {
      ...{ shows, there: records ?? [] },
    },
  );
  assert.equal(app.answer.ok, true);
  assert.deepEqual(got, { other: open, said: "a" });
});

test("(S) of an action with a role, whoever asked hears only the code and the name", async () => {
  const refuse: AppOptions["refuse"] = () => new RaisedDataError("access.field_denied", "secret", ["billing"]);
  const create: Code = async (ctx) => void (await ctx.run("note.create", { title: "a" }));
  // The role of the caller counts for what it calls.
  const definitions = [outer(create, { calls: ["note.create"], runsAs: "robot" })];
  const { answer, texts } = await answerOf(definitions, { refuse });
  assert.deepEqual(answer, {
    ...{ ok: false, code: "access.field_denied", message: "A part of the action was refused.", action: "note.create" },
  });
  assert.deepEqual(texts, [["note.create", "secret"]]);
  // The same before it runs.
  const inner = actionOf("note.inner", async () => ({}), { input: { a: id("note") } });
  const naming = outer(async (ctx) => void (await ctx.run("note.inner", { a: hidden })), { runsAs: "later" });
  const other = await answerOf([naming, inner], { ...onlyOpen, later: [allow("note.inner")] });
  assert.deepEqual(other.answer, {
    ...{ ok: false, code: "data.not_found", message: "A part of the action was refused.", action: "note.inner" },
  });
  assert.deepEqual(other.texts, [["note.inner", "data.not_found: There is no such record, or you may not see it. a"]]);
});

test("a wrong input is a fault of the code, and only the report says what is wrong (rule 34)", async () => {
  const inner = actionOf("note.inner", async () => ({}), { input: { title: string() } });
  const calling = outer(async (ctx) => void (await ctx.run("note.inner", { title: 5 })));
  const { answer, texts } = await answerOf([calling, inner]);
  assert.partialDeepStrictEqual(answer, { ...nothingSaved, code: "action.failed" });
  assert.ok(!("fields" in answer) && !("faults" in answer));
  assert.deepEqual(texts, [["note.inner", "note.outer calls note.inner with a wrong input. title: Expected: a text."]]);
});

test("an action that nobody may do never runs, also when another one calls it (rule 44)", async () => {
  const runs = counter();
  const inner = (risk: unknown) => actionOf("note.inner", runs.count, { risk });
  const { answer } = await answerOf([hiding, inner("forbidden")]);
  assert.partialDeepStrictEqual(answer, { code: "action.forbidden", action: "note.inner" });
  const app = appOf({ definitions: [hiding, inner("risky")] });
  assert.partialDeepStrictEqual(await app.run("note.outer", {}, { cause: "command" }), {
    ...{ code: "approval.not_available", action: "note.inner" },
  });
  assert.equal(runs.sum, 0);
});

test("eight levels pass, and the ninth does not (rule 32)", async () => {
  const chain = (levels: number) =>
    Array.from({ length: levels }, (_, index) => {
      const [name, next] = [index, index + 1].map((at) => (at === 0 ? "note.outer" : `note.level${at + 1}`));
      const isLast = index === levels - 1;
      const run: Code = async (ctx) =>
        void (await (isLast ? ctx.data.note.create({ title: "a" }) : ctx.run(next ?? "", {})));
      return actionOf(name ?? "", run, isLast ? {} : { calls: [next] });
    });
  const eight = await answerOf(chain(8));
  assert.deepEqual([eight.answer.ok, eight.app.data.saved[0]?.records.length], [true, 1]);
  const { answer, app, texts } = await answerOf(chain(9));
  assert.partialDeepStrictEqual(answer, { ...nothingSaved, code: "action.too_deep", action: "note.level9" });
  assert.deepEqual(app.data.saved, []);
  assert.deepEqual(texts, [["note.level9", "note.level8 calls note.level9 on level 9. There are 8 at most."]]);
});

test("a call without await fails the whole, and the other one can change nothing more (rule 31)", async () => {
  const [begun, gate] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  let settled = false;
  const settle = () => {
    settled = true;
  };
  const inner = actionOf("note.inner", async (ctx) => {
    begun.resolve();
    await gate.promise;
    ctx.data.note.create({ title: "late" }).then(settle, settle);
    return {};
  });
  const forgetting = outer(async (ctx) => {
    ctx.run("note.inner", {});
    await begun.promise;
  });
  const { app, answer, texts } = await answerOf([forgetting, inner]);
  assert.partialDeepStrictEqual(answer, { ...nothingSaved, code: "action.failed" });
  assert.deepEqual(texts, [
    ["note.outer", "note.outer ended while a call of ctx still ran: ctx.run. Write await before each call."],
  ]);
  gate.resolve();
  await nextTurn();
  assert.deepEqual([settled, app.data.saved], [false, []]);
  // Once for `ctx.data`, and once for `create`.
  const late = "Error: note.inner has ended, so its ctx is closed. Write await before each call.";
  assert.deepEqual(
    app.reports.slice(1).map(({ action, error }) => [action, String(error)]),
    [1, 2].map(() => ["note.inner", late]),
  );
});

test("whoever refuses gives their own sentence, also in a called action, and nothing is saved", async () => {
  const message = "An invoice needs a line.";
  const inner = actionOf("note.inner", async (ctx) => {
    await ctx.data.note.create({ title: "a" });
    refuse(message);
  });
  for (const [action, definitions] of [
    ["note.inner", [inner]],
    ["note.outer", [inner, hiding]],
  ] as const) {
    const { run, data } = appOf({ definitions });
    assert.deepEqual(await run(action, {}), { ok: false, code: "action.refused", message, action: "note.inner" });
    assert.deepEqual(data.saved, []);
  }
  // Too long for a caller, so it is a mistake of the code.
  const { run } = appOf({ definitions: [actionOf("note.inner", async () => refuse("a".repeat(201)))] });
  const answer = await run("note.inner", {});
  assert.equal("code" in answer && answer.code, "action.failed");
});

test("code that catches a refusal goes on", async () => {
  const catching = actionOf("note.inner", async (ctx) => {
    await ctx.data.note.create({ title: "a" });
    try {
      refuse("No.");
    } catch {}
    return {};
  });
  const { run, data } = appOf({ definitions: [catching] });
  assert.equal((await run("note.inner", {})).ok, true);
  assert.equal(data.saved.length, 1);
});

test("(S) a helper that works for two requests at once refuses only the one that it is about", async () => {
  const waiting: { readonly title: string; readonly end: (error?: unknown) => void }[] = [];
  /** Answers both together, in the turn of whoever came second. */
  const check = (title: string) =>
    new Promise<void>((resolve, reject) => {
      waiting.push({ title, end: (error) => (error === undefined ? resolve() : reject(error)) });
      for (const one of waiting.length === 2 ? waiting : []) {
        try {
          one.end(one.title === "Kim" ? refuse("No.") : undefined);
        } catch (error) {
          one.end(error);
        }
      }
    });
  const checked = actionOf("note.inner", (_, { title }) => check(title), { input: { title: string() } });
  const { run } = appOf({ definitions: [checked] });
  const answers = await Promise.all(["Kim", "Ana"].map((title) => run("note.inner", { title })));
  assert.deepEqual(
    answers.map(({ ok }) => ok),
    [false, true],
  );
});
