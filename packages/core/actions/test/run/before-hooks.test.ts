// The hooks before an action: they refuse it or change its input (RFC 23 rules 3, 8, 20, 21, 23 and 24).
import assert from "node:assert/strict";
import { test } from "node:test";
import { refuse } from "@unpublished/contracts";
import {
  add,
  type Code,
  failedIn,
  hidden,
  hook,
  idOf,
  open,
  other,
  outcomeOf,
  ran,
  sent,
  shows,
  there,
} from "../support/before-hooks.ts";
import { type AppOptions, appOf, codeOf, tom } from "../support/runner.ts";

test("a hook refuses with its message, also if it is optional, and one that catches this goes on", async () => {
  const message = `No.${"é".repeat(197)}`; // 200 characters.
  for (const optional of [false, true]) {
    const { app, answer, reports } = await outcomeOf([hook("app.guard", () => refuse(message), { optional })]);
    assert.deepEqual(answer, { ok: false, code: "action.refused", message, hook: "app.guard" });
    assert.deepEqual([ran, app.data.begun, reports], [[], 0, []]);
  }
  const catching: Code = async () => {
    try {
      refuse(message);
    } catch {}
  };
  assert.equal((await outcomeOf([hook("app.guard", catching)])).answer.ok, true);
});

test("a refusal with a message of another form is a failure of the hook", async () => {
  for (const message of ["", "a".repeat(201), 5]) {
    const { answer, titles, reports } = await outcomeOf([hook("app.guard", () => refuse(message as string))]);
    assert.deepEqual(answer, failedIn(answer, "app.guard"));
    assert.deepEqual([titles, reports], [[], [["app.guard", "refuse needs a text of 1 to 200 characters."]]]);
  }
});

test("(S) a hook that still uses the refuse of its call ends the action, also if it is optional or catches it", async () => {
  const text = "app.guard calls the refuse that it gets, which is gone. Import refuse from the SDK, like defineHook.";
  const old = (call: object) => (call as { readonly refuse: (message: string) => never }).refuse("No.");
  const catching: Code = (_, call) => {
    try {
      old(call);
    } catch {}
  };
  for (const run of [(_, call) => old(call), catching] satisfies Code[]) {
    const { answer, titles, reports } = await outcomeOf([hook("app.guard", run, { optional: true })]);
    assert.deepEqual(answer, failedIn(answer, "app.guard"));
    assert.deepEqual([titles, reports], [[], [["app.guard", text]]]);
  }
});

test("rule 20: what a hook gives is saved, the next one sees it, and what it does to its own copy counts for nothing", async () => {
  const seen: unknown[] = [];
  const cost = { amount: "5", currency: "EUR" };
  const kept: Record<string, unknown> = { ...sent, title: "changed", cost };
  const hooks = [
    hook("app.b", (_, { input }) => {
      seen.push(input);
      kept["title"] = "too late";
      cost.amount = "500";
    }),
    hook("app.a", async (_, { input }) => {
      seen.push(structuredClone(input));
      Object.assign(input, { title: "only in the copy" });
      return { input: kept };
    }),
  ];
  const { answer, titles, reports } = await outcomeOf(hooks);
  assert.deepEqual(answer, { ok: true, output: {}, hidden: false, repeated: false });
  const changed = { ...sent, title: "changed", cost: { amount: "5", currency: "EUR" } };
  assert.deepEqual(ran, [changed]);
  assert.deepEqual([seen, titles, reports], [[sent, changed], ["changed"], []]);
  assert.deepEqual(
    (await outcomeOf([hook("app.a", (_, { input }) => void Object.assign(input, { title: "b" }))])).titles,
    ["a"],
  );
});

test("rules 20, 21 and 24: what is no input fails the hook, and an optional one is passed over with a report", async () => {
  const wrong = "app.a gave something else than { input }. A hook that refuses has to call refuse.";
  const cases: readonly [Code, string][] = [
    [() => false, wrong],
    [() => null, wrong],
    [() => ({ input: sent, more: 1 }), wrong],
    [() => ({ title: "b" }), wrong],
    [
      () => ({
        get input() {
          return sent;
        },
      }),
      wrong,
    ],
    [async () => Promise.reject(new Error("secret-text")), "secret-text"],
    [() => ({ input: { on: open, title: 5 } }), "app.a gave a wrong input for note.add. title: Expected: a text."],
    [
      () => ({ input: { ...sent, titel: "b" } }),
      "app.a gave a wrong input for note.add. titel: Expected: no field with this name.",
    ],
    [
      () => ({ input: { ...sent, on: other } }),
      "app.a changed the field on. A hook cannot give an action another target.",
    ],
    [() => ({ input: { ...sent, from: hidden } }), "app.a brought in a record that it may not read: from."],
    [() => ({ input: { ...sent, from: idOf(9) } }), "app.a brought in a record that it may not read: from."],
  ];
  for (const [run, text] of cases) {
    const failed = await outcomeOf([hook("app.a", run)]);
    assert.deepEqual(failed.answer, failedIn(failed.answer, "app.a"), text);
    assert.deepEqual([failed.titles, failed.reports], [[], [["app.a", text]]]);
    const passed = await outcomeOf([hook("app.a", run, { optional: true })]);
    assert.deepEqual([passed.code, passed.titles, passed.reports], [passed.answer, ["a"], [["app.a", text]]]);
    assert.equal("ok" in passed.answer && passed.answer.ok, true);
  }
});

test("rule 21: a hook keeps the version that the caller had seen, and cannot give another one", async () => {
  const given = { id: open, version: 1, title: "b" };
  const run = async (input: object) => {
    const hooks = [hook("app.a", () => ({ input }), { on: "note.update" })];
    const app = appOf({ rights: ["note.update"], there, more: { hooks } });
    return [codeOf(await app.run("note.update", given)), app.data.asked.map(({ values, seen }) => [values, seen])];
  };
  const changed = [[{ title: "c" }, { version: 1 }]];
  const saved = { ok: true, output: { id: open, version: 2 }, hidden: false, repeated: false };
  assert.deepEqual(await run({ id: open, title: "c" }), [saved, changed]);
  assert.deepEqual(await run({ id: open, version: 1, title: "c" }), [saved, changed]);
  assert.deepEqual(await run({ id: open, version: 2, title: "c" }), ["action.hook_failed", []]);
  assert.deepEqual(await run({ id: open, expectedEditVersion: 1, title: "c" }), ["action.hook_failed", []]);
});

test("(S) rules 3 and 21: a plugin's hook has its own role, one of the app that of its action, and nobody more", async () => {
  const readers: unknown[] = [];
  const watching: typeof shows = (bearers, record) => {
    readers.push(bearers[0]?.kind === "system" ? bearers[0].roles : bearers[0]?.kind);
    return shows(bearers, record);
  };
  const reading: Code = async (ctx, { input }) => {
    await ctx.data.note.get(open);
    return { input: { ...input, also: hidden } };
  };
  const asRole = { ...add, runsAs: "robot" };
  for (const [name, definition, role, code] of [
    ["csat.a", add, ["csat.system"], "saved"],
    ["app.a", add, "member", "action.hook_failed"],
    ["app.a", asRole, ["robot"], "saved"],
  ] as const) {
    readers.length = 0;
    const { answer } = await outcomeOf([hook(name, reading)], { definitions: [definition], shows: watching });
    assert.equal("code" in answer ? answer.code : "saved", code, name);
    // The first look is for the target, and is of Ana.
    assert.deepEqual([readers[0], readers[1]], ["member", role]);
  }
  // What a plugin brought in stays its own when a hook of the app gives it back.
  const passing: Code = (_, { input }) => ({ input: { ...input, title: "b" } });
  const both = [hook("app.a", passing, { after: ["csat.a"] }), hook("csat.a", reading)];
  assert.deepEqual((await outcomeOf(both)).titles, ["b"]);
});

test("(S) rule 21: when the right to an ID that a hook brought in ends before step 9, the action ends, optional or not", async () => {
  for (const optional of [false, true]) {
    for (const lost of [other, open]) {
      let looks = 0;
      const holds: NonNullable<AppOptions["holds"]> = ({ id: note }) => {
        looks += note === lost ? 1 : 0;
        return note !== lost || looks < 2;
      };
      const bring = hook("app.a", (_, { input }) => ({ input: { ...input, from: other } }), { optional });
      const { answer, titles } = await outcomeOf([bring], { holds });
      // What Ana sent herself is hers.
      assert.deepEqual([codeOf(answer), titles], [lost === other ? "action.hook_failed" : "data.not_found", []]);
      assert.deepEqual([ran, "hook" in answer && answer.hook], [[], lost === other && "app.a"]);
      assert.deepEqual("fields" in answer ? answer.fields : [], lost === other ? [] : ["on"]);
    }
  }
});

test("(S) rule 8: no hook runs for somebody who may not do it, or names a record that is hidden from them", async () => {
  let runs = 0;
  const count = () => {
    runs += 1;
  };
  const hooks = [hook("csat.a", count)];
  assert.equal((await outcomeOf(hooks, {}, { ...sent, on: hidden })).code, "data.not_found");
  assert.equal((await outcomeOf(hooks, {}, { ...sent, from: hidden })).code, "data.not_found");
  assert.equal((await outcomeOf(hooks, {}, { ...sent, title: 5 })).code, "input.invalid");
  const { app } = await outcomeOf([]);
  assert.equal(codeOf(await app.run("note.add", sent, { asker: tom })), "access.denied");
  assert.equal(runs, 0);
});

test("(S) rule 7: the risk is worked out for the input that the hooks left", async () => {
  const risky = {
    ...add,
    risk: ({ input }: { input: { title?: string } }) => (input.title === "all" ? "forbidden" : "low"),
  };
  const definitions = [risky as typeof add];
  const change = (title: string) => [hook("app.a", (_, { input }) => ({ input: { ...input, title } }))];
  assert.equal((await outcomeOf(change("all"), { definitions })).code, "action.forbidden");
  assert.deepEqual((await outcomeOf(change("b"), { definitions }, { ...sent, title: "all" })).titles, ["b"]);
});
