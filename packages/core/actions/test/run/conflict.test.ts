// RFC 24 rule 13: a refused change says which version is there now, and what changed since.
import assert from "node:assert/strict";
import { test } from "node:test";
import { defineAction } from "@unpublished/contracts";
import { DataError, RaisedDataError } from "@unpublished/data";
import { type AppOptions, appOf } from "../support/runner.ts";

const id = "0197f0c2-0000-7000-8000-000000000001";
const note = { collection: "note", id };
/** Version 8 changed the title, and version 9 what is billed. */
const history = [
  { ...note, version: 7, title: "Help", billing: "none" },
  { ...note, version: 8, title: "Help me", billing: "none" },
  { ...note, version: 9, title: "Help me", billing: "Acme" },
];
const editor = (options: AppOptions = {}) => appOf({ rights: ["note.update"], there: history, ...options });
const refused = { ok: false, code: "data.version_conflict", message: "The record changed after you read it." };

test("S-043: a conflict has the version of now, and that one can be sent next", async () => {
  const { run, data } = editor();
  const answer = await run("note.update", { id, version: 8, title: "Mine" });
  assert.deepEqual(answer, { ...refused, current: { version: 9, changed: ["billing"] } });
  assert.deepEqual(data.saved, []);
  const again = await run("note.update", { id, version: 9, title: "Mine" });
  assert.deepEqual(again, { ok: true, output: { id, version: 10 }, hidden: false, repeated: false });
});

test("S-043: changed has each field that changed since the version that was sent, whichever way it was sent", async () => {
  const { run } = editor();
  for (const seen of ["version", "expectedEditVersion"]) {
    const answer = await run("note.update", { id, [seen]: 7, title: "Mine" });
    assert.deepEqual(answer, { ...refused, current: { version: 9, changed: ["title", "billing"] } });
  }
});

test("(S) changed names no field that the caller may not read", async () => {
  for (const [hidden, changed] of [
    [["billing"], ["title"]],
    [["title", "billing"], []],
  ] as const) {
    const { run } = editor({ showsField: (_, field) => !hidden.some((one) => one === field) });
    const answer = await run("note.update", { id, version: 7 });
    assert.deepEqual(answer, { ...refused, current: { version: 9, changed } });
  }
});

/** The first try ends in a collision. Before the second one, somebody else has saved version 10. */
function overtaken(meanwhile: () => void = () => {}, options: AppOptions = {}) {
  const there = [...history];
  const refuse = () => {
    if (there.length === history.length) {
      there.push({ ...note, version: 10, title: "Theirs", billing: "Acme" });
      meanwhile();
    }
    return undefined;
  };
  return editor({ there, refuse, collisions: 1, ...options });
}

test("after a collision, the version is that of the last try", async () => {
  const { run, data } = overtaken();
  const answer = await run("note.update", { id, version: 9, title: "Mine" });
  assert.deepEqual(answer, { ...refused, current: { version: 10, changed: ["title"] } });
  assert.deepEqual([data.asked.length, data.saved], [2, []]);
});

test("(S) whoever may not read the record any more in the last try hears nothing of its version", async () => {
  let isShown = true;
  const hide = () => {
    isShown = false;
  };
  const { run } = overtaken(hide, { shows: () => isShown });
  assert.deepEqual(await run("note.update", { id, version: 9, title: "Mine" }), {
    ...{
      ok: false,
      code: "data.not_found",
      message: "There is no such record, or you may not see it: id.",
      fields: ["id"],
    },
  });
});

const odd = (more: object) =>
  defineAction("note.odd", {
    ...{ summary: "Test", input: {}, output: {}, risk: "low", writes: ["note"], ...more },
    run: async (ctx) => {
      await ctx.data.note.update(id, { title: "Mine" }, { version: 8 });
      return {};
    },
  });

test("(S) a conflict on a record that code changed has no version", async () => {
  const { run } = editor({ definitions: [odd({})] });
  assert.deepEqual(await run("note.odd", {}), refused);
});

test("(S) with runsAs, the caller hears only the code and the action, and the report has the rest", async () => {
  const { run, reports } = editor({ definitions: [odd({ runsAs: "robot" })] });
  assert.deepEqual(await run("note.odd", {}), {
    ...{ ok: false, code: "data.version_conflict", message: "A part of the action was refused.", action: "note.odd" },
  });
  const [{ error } = {}] = reports;
  assert.ok(error instanceof DataError);
  assert.deepEqual(error.current, { version: 9, changed: ["billing"] });
});

test("no other failure has a version", async () => {
  const { run } = editor();
  const unseen = await run("note.update", { id, title: "Mine" });
  assert.deepEqual(unseen, { ok: false, code: "data.version_required", message: "Say which version you saw." });

  const refuse = () => new RaisedDataError("data.locked", "It is locked.", [], { version: 9, changed: ["billing"] });
  const locked = await editor({ refuse }).run("note.update", { id, version: 9, title: "Mine" });
  assert.deepEqual(locked, { ok: false, code: "data.locked", message: "It is locked." });
});
