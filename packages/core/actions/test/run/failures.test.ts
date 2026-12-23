import assert from "node:assert/strict";
import { test } from "node:test";
import { type ActionContext, defineAction, string } from "@unpublished/contracts";
import { DataError } from "@unpublished/data";
import { appOf } from "../support/runner.ts";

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
  assert.match(answer.number ?? "", /^[1-9][0-9]{11}$/);
  assert.deepEqual(answer, {
    ...{ ok: false, code: "action.failed", number: answer.number },
    message: "The action failed, and nothing was saved. Tell the operator the number.",
  });
  assert.deepEqual(app.data.saved, []);
  const [entry, ...others] = app.reports;
  assert.deepEqual([entry?.action, entry?.number, others], ["note.odd", answer.number, []]);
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

test("code that fails after it created a record saves nothing", async () => {
  const error = await failing(async (ctx) => {
    await ctx.data.note?.create({ title: "a" });
    throw new Error("too late");
  });
  assert.equal(messageOf(error), "too late");
});

test("the output has exactly the fields that the action names (rule 42)", async () => {
  const output = { title: string({ required: true, max: 5 }) };
  const missing = await failing(async () => ({}), { output });
  assert.equal(messageOf(missing), "The output field title: It is missing.");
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
    app.reports.map(({ action, number, error }) => [action, number, messageOf(error)]),
    [["note.odd", undefined, 'These are no fields of the output: "b\\nc".']],
  );
});

test("an error of `data` reaches the caller as it was thrown, and only if `data` threw it", async () => {
  const refuse = () => new DataError("access.field_denied", "You may not write this field.", ["billing"]);
  const answer = {
    ...{ ok: false, code: "access.field_denied", message: "You may not write this field.", fields: ["billing"] },
  };
  const changing: Code = async (ctx) => {
    try {
      await ctx.data.note?.create({ title: "a" });
    } catch (error) {
      throw Object.assign(error as object, { message: "marked", code: "marked", fields: ["marked"] });
    }
  };
  const app = appOf({ definitions: [actionOf(changing)], refuse });
  assert.deepEqual(await app.run("note.odd", {}), answer);
  assert.deepEqual(await app.run("note.create", { title: "a" }), answer);
  assert.deepEqual([app.data.saved, app.reports], [[], []]);

  await failing(async () => {
    throw new DataError("access.denied", "marked");
  });
  await failing(async () => {
    throw Object.assign(new Error("marked"), { code: "database.busy" });
  });
});

test("the workspace never comes from the input or from the code", async () => {
  const app = appOf({
    definitions: [actionOf(async (ctx) => ctx.data.note?.create({ title: "a", workspaceId: "B" }))],
  });
  for (const [name, input] of [
    ["note.odd", {}],
    ["note.odd", { workspaceId: "B" }],
    ["note.create", { title: "a", workspaceId: "B" }],
  ] as const) {
    const answer = await app.run(name, input);
    assert.ok(!answer.ok);
    assert.deepEqual([answer.code, answer.fields], ["input.invalid", ["workspaceId"]]);
  }
  assert.deepEqual(app.data.saved, []);
});

test("code reaches only what its action names, and what is built", async () => {
  const onlyTitle = { writes: ["note.title"] };
  const tries: [string, Code, object?][] = [
    [
      'note.odd uses a collection that it does not name under "writes". There it names: note.',
      async (ctx) => ctx.data.task,
    ],
    [
      'note.odd uses a collection that it does not name under "writes". There it names: note.',
      async (ctx) => Reflect.get(ctx.data, "__proto__"),
    ],
    [
      'The action creates a record, and names only fields of this collection under "writes".',
      async (ctx) => ctx.data.note?.create({ title: "a" }),
      onlyTitle,
    ],
    ["The framework cannot do this yet: ctx.run.", (ctx) => ctx.run("note.create", {})],
    ["The framework cannot do this yet: ctx.use.", async (ctx) => ctx.use("mail" as never)],
    ["The framework cannot do this yet: ctx.emit.", async (ctx) => ctx.emit("note.added", "")],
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
