// What the report says of an action that went wrong while it ran, each text whole.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type ActionContext, defineAction, string } from "@unpublished/contracts";
import { appOf } from "../support/runner.ts";

/** Runs an action with these parts. The caller has to hear nothing but this code, and gets one text in the report. */
async function reported(code: string, parts: object): Promise<string> {
  const definition = defineAction("note.odd", {
    ...{ summary: "Test", input: { title: string() }, output: {}, risk: "low", run: async () => ({}) },
    ...parts,
  });
  const app = appOf({ definitions: [definition] });
  const answer = await app.run("note.odd", { title: "s3cret" });
  assert.ok(!answer.ok);
  assert.equal(answer.code, code);
  const [report, ...others] = app.reports;
  assert.deepEqual([others, app.data.saved], [[], []]);
  const text = report?.error instanceof Error ? report.error.message : assert.fail();
  assert.ok(!`${text}${answer.message}`.includes("s3cret"), text);
  return text;
}

test("a method that a collection does not have: the ones that it has are named", async () => {
  for (const name of ["insert", "restore"]) {
    const run = async (ctx: ActionContext, input: object) =>
      (ctx.data.note as unknown as Record<string, (values: object) => unknown>)[name]?.(input);
    assert.equal(
      await reported("action.failed", { run }),
      `A collection has no "${name}". There are get, find, each, findOne, exists, count, sum, history, create, update, delete and add.`,
    );
  }
});

test("a collection can be returned from a function that somebody waits for, and written as JSON", async () => {
  let text = "";
  const run = async (ctx: ActionContext) => {
    const notes = await (async () => ctx.data.note)();
    text = JSON.stringify({ notes, keys: Object.keys(notes) });
    return {};
  };
  const definition = defineAction("note.odd", { summary: "Test", input: {}, output: {}, risk: "low", run });
  const answer = await appOf({ definitions: [definition] }).run("note.odd", {});
  assert.ok(answer.ok, JSON.stringify(answer));
  assert.equal(
    text,
    '{"notes":{},"keys":["get","find","each","findOne","exists","count","sum","history","create","update","delete","add"]}',
  );
});

test("something that the definition does not name: the report says what to add", async () => {
  const run = async (ctx: ActionContext) => ctx.data.note.create({ title: "a" });
  assert.equal(
    await reported("action.undeclared", { run }),
    'note.odd writes note, and its definition does not say so. Add "note" to writes.',
  );
});

test("RFC 14 rule 50: the report says how a function for the risk failed, and has no text of its error", async () => {
  const cases: [how: string, risk: (of: { input: { title: string } }) => unknown][] = [
    [
      "threw an error",
      ({ input }) => {
        throw new Error(`Not ${input.title}.`);
      },
    ],
    ["gave nothing", () => {}],
    ["gave a promise, and it has to answer at once", async () => "low"],
    ['gave something else than "low", "risky" or "forbidden"', ({ input }) => input.title],
  ];
  for (const [how, risk] of cases) {
    const text = `The function for the risk of note.odd ${how}, so nobody may do this.`;
    assert.equal(await reported("action.forbidden", { risk }), text);
  }
});
