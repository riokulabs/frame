import assert from "node:assert/strict";
import { test } from "node:test";
import { type ActionContext, type Collection, type CollectionName, defineAction, string } from "@unpublished/contracts";
import { DataError, RaisedDataError } from "@unpublished/data";
import { ana, appOf, tom } from "../support/runner.ts";

type Code = (ctx: ActionContext, input: { title?: string }) => Promise<unknown>;
const actionOf = (run: Code, more: object = {}) =>
  defineAction("note.odd", {
    ...{ summary: "Test", input: { title: string() }, output: {}, risk: "low", writes: ["note"], ...more },
    run: run as never,
  });

/** Runs this code, which has to fail with a number. Gives what the report has. */
async function failing(run: Code, more?: object) {
  const app = appOf({ definitions: [actionOf(run, more)] });
  const answer = await app.run("note.odd", {});
  assert.ok(!answer.ok);
  assert.match(answer.request ?? "", /^[1-9][0-9]{11}$/);
  assert.deepEqual(answer, {
    ...{ ok: false, code: "action.failed", request: answer.request },
    message: "The action failed, and nothing was saved. Tell the operator the number.",
  });
  assert.deepEqual(app.data.saved, []);
  const [entry, ...others] = app.reports;
  assert.deepEqual([entry?.action, entry?.request, others], ["note.odd", answer.request, []]);
  return entry?.error;
}
const messageOf = (error: unknown) => (error instanceof Error ? error.message : assert.fail());

test("whatever the code throws, the caller gets a number, and the report has both (rule 34)", async () => {
  const hostile = Object.defineProperty(new Error(), "message", {
    get: () => {
      throw new Error("again");
    },
  });
  const password = `hunter2\n${"x".repeat(3_000)}`;
  for (const thrown of ["a text", null, undefined, hostile, new Error(password)]) {
    const error = await failing(async () => {
      throw thrown;
    });
    assert.equal(error, thrown);
  }
});

test("a failure says what the caller can do (rule 55)", async () => {
  const app = appOf({ definitions: [actionOf(async () => ({}))] });
  const asked = { workspaceId: "A", asker: ana, cause: "request", action: "note.odd" } as const;
  const fixes = [
    await app.unchecked.runAction({ ...asked, action: "note.nothing", input: {} }),
    await app.unchecked.runAction({
      ...asked,
      asker: tom,
      input: {},
    }),
    await app.unchecked.dryRun({ ...asked, input: {} }),
  ].map((answer) => !answer.ok && [answer.code, answer.fix]);
  assert.deepEqual(fixes, [
    ["action.unknown", "Look up the name of the action in the description of the app."],
    ["access.denied", "Ask whoever manages the roles for the right to do this."],
    ["action.not_available", "Do it without this part."],
  ]);
});

test("a dry run that fails has the same number as its report, under the same name", async () => {
  const lost = new Error("hunter2");
  const principalsOf = () => Promise.reject(lost);
  const app = appOf({ definitions: [actionOf(async () => ({}))], more: { principalsOf } });
  const answer = await app.runner.dryRun({
    ...{ workspaceId: "A", asker: ana, cause: "request", action: "note.odd", input: {} },
  });
  const { request } = answer;
  assert.match(request ?? "", /^[1-9][0-9]{11}$/);
  const message = "The action failed, and nothing was saved. Tell the operator the number.";
  assert.deepEqual(answer, { ok: false, code: "action.failed", message, request });
  assert.deepEqual(app.reports, [{ action: "note.odd", request, code: "action.failed", error: lost }]);
});

test("code that fails after it created a record saves nothing", async () => {
  const error = await failing(async (ctx) => {
    await ctx.data.note.create({ title: "a" });
    throw new Error("too late");
  });
  assert.equal(messageOf(error), "too late");
});

test("the output has exactly the fields that the action names (rule 42)", async () => {
  const output = { title: string({ required: true, max: 5 }) };
  const missing = await failing(async () => ({}), { output });
  assert.equal(messageOf(missing), "The output field title: Expected: a value.");
  const long = await failing(async () => ({ title: "marked" }), { output });
  assert.match(messageOf(long), /^The output field title: Expected: /);
  assert.doesNotMatch(messageOf(long), /marked/);
  assert.equal(messageOf(await failing(async () => "text", { output })), "The output is no plain object.");
  const trap = new Proxy({}, { getPrototypeOf: () => assert.fail("trap") });
  assert.equal(messageOf(await failing(async () => trap, { output })), "trap");

  const app = appOf({ definitions: [actionOf(async () => ({ title: "a", "b\nc": "marked" }), { output })] });
  assert.deepEqual(await app.run("note.odd", {}), {
    ...{ ok: true, output: { title: "a" }, hidden: false, repeated: false },
  });
  assert.equal(app.data.saved.length, 1);
  assert.deepEqual(
    app.reports.map(({ action, request, error }) => [action, request, messageOf(error)]),
    [["note.odd", undefined, 'These are no fields of the output: "b\\nc".']],
  );
});

test("an error of `data` reaches the caller as it was thrown, and only if `data` threw it", async () => {
  const refuse = () => new RaisedDataError("access.field_denied", "You may not write this field.", ["billing"]);
  const answer = {
    ...{ ok: false, code: "access.field_denied", message: "You may not write this field.", fields: ["billing"] },
  };
  const changing: Code = async (ctx) => {
    try {
      await ctx.data.note.create({ title: "a" });
    } catch (error) {
      throw Object.assign(error as object, { message: "marked", code: "marked", fields: ["marked"] });
    }
  };
  const app = appOf({ definitions: [actionOf(changing)], refuse });
  assert.deepEqual(await app.run("note.odd", {}), answer);
  assert.deepEqual(await app.run("note.create", { title: "a" }), answer);
  assert.deepEqual([app.data.saved, app.reports], [[], []]);

  await failing(async () => {
    throw new RaisedDataError("access.denied", "marked");
  });
  await failing(async () => {
    throw Object.assign(new Error("marked"), { code: "database.busy" });
  });
});

test("a wrong value that the code gave to ctx is no fault of the caller (rule 34)", async () => {
  const code: Code = async (ctx) => ctx.data.note.create({ title: "a", workspaceId: "B" });
  const hiding: Code = async (ctx, input) => {
    await code(ctx, input).catch((error) => Object.assign(error, { code: "changed", fields: [], stack: "" }));
    return {};
  };
  for (const [run, more] of [[code], [hiding], [code, { runsAs: "robot" }]] as [Code, object?][]) {
    const error = await failing(run, more);
    assert.ok(error instanceof DataError);
    assert.deepEqual([error.code, error.fields], ["input.invalid", ["workspaceId"]]);
    assert.match(error.stack ?? "", /failures\.test\.ts/); // The place in the code.
  }
  // In an action of the model, no code stands in between.
  const app = appOf({ refuse: () => new RaisedDataError("input.invalid", "Too long.", ["title"]) });
  assert.deepEqual(await app.run("note.create", { title: "a" }), {
    ...{ ok: false, code: "input.invalid", message: "Too long.", fields: ["title"] },
  });
});

test("the workspace never comes from the input or from the code", async () => {
  const app = appOf({
    definitions: [actionOf(async (ctx) => ctx.data.note.create({ title: "a", workspaceId: "B" }))],
  });
  for (const [name, input] of [
    ["note.odd", {}],
    ["note.odd", { workspaceId: "B" }],
    ["note.create", { title: "a", workspaceId: "B" }],
  ] as const) {
    const answer = await app.run(name, input);
    assert.ok(!answer.ok);
    const ofCode = name === "note.odd" && !("workspaceId" in input);
    assert.deepEqual(
      [answer.code, answer.fields],
      ofCode ? ["action.failed", undefined] : ["input.invalid", ["workspaceId"]],
    );
  }
  assert.deepEqual(app.data.saved, []);
});

test("a name that no collection has throws, also when the code hides it, and the report names those there are", async () => {
  for (const name of [
    "notes",
    "Note",
    "__proto__",
    "constructor",
    "toString",
    "sys_commit",
    "sys_member",
    "member",
    "survey",
    "",
  ]) {
    const expected = `There is no collection ${JSON.stringify(name)}. These are the collections: "core.member", "csat.survey", "note", "task".`;
    const code: Code = async (ctx) => {
      await ctx.data.note.create({ title: "a" });
      ctx.data[name as CollectionName];
    };
    const hiding: Code = async (ctx, input) => {
      await code(ctx, input).catch(() => {});
      return {};
    };
    assert.equal(messageOf(await failing(code)), expected);
    assert.equal(messageOf(await failing(hiding)), expected);
  }
});

test("a member can be read, and only the actions of the core change one (RFC 24 rule 42)", async () => {
  const code: Code = async (ctx) => {
    await ctx.data["core.member"].get("m1");
    return {};
  };
  assert.equal(messageOf(await failing(code)), "The data in memory cannot do this."); // So it gets to `data`.
  // The types do not offer it, and JavaScript has none.
  const membersIn = (ctx: ActionContext) => ctx.data["core.member"] as Collection;
  const changes: Code[] = [
    async (ctx) => membersIn(ctx).delete("m1"),
    async (ctx) => membersIn(ctx).create({}),
    async (ctx) => membersIn(ctx).update("m1", {}),
    async (ctx) => membersIn(ctx).add("m1", {}),
  ];
  for (const change of changes) {
    const error = await failing(change);
    assert.ok(error instanceof TypeError);
    assert.equal(error.message, "Only the actions of the core change core.member.");
  }
});

test("a collection of a plugin has its whole name", async () => {
  const code: Code = async (ctx) => {
    await ctx.data["csat.survey"].create({ title: "a" });
    return {};
  };
  const app = appOf({ definitions: [actionOf(code, { writes: ["csat.survey"] })] });
  assert.equal((await app.run("note.odd", {})).ok, true);
  assert.deepEqual(
    app.data.saved[0]?.records.map(({ collection }) => collection),
    ["csat.survey"],
  );
});

test("code cannot use a plugin yet, and an event is about the ID of a record", async () => {
  const tries: [string, Code, object?][] = [
    ["The framework cannot do this yet: ctx.use.", async (ctx) => ctx.use("mail" as never)],
    [
      "The event note.added needs the ID of a record. Anybody who hears of it reads the record.",
      async (ctx) => ctx.emit("note.added", { id: "1" } as never),
      { emits: ["note.added"] },
    ],
  ];
  for (const [message, code, more] of tries) {
    assert.equal(messageOf(await failing(code, more)), message);
  }
});

test("an error of the database has a code of its own, and the report has the error", async () => {
  const codes = {
    "database.unavailable": "workspace.unavailable",
    "database.busy": "system.busy",
    "database.conflict": "system.busy",
    "database.outcome_unknown": "system.outcome_unknown",
  };
  for (const [code, told] of Object.entries(codes)) {
    const error = Object.assign(new Error("marked"), { code });
    const app = appOf({ refuse: () => error });
    const answer = await app.run("note.create", { title: "a" });
    assert.ok(!answer.ok);
    assert.equal(answer.code, told);
    assert.doesNotMatch(JSON.stringify(answer), /marked/);
    assert.deepEqual(app.reports, [{ action: "note.create", error }]);
  }
});
