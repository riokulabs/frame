// Whoever creates a record may choose its ID (RFC 14 rule 13, RFC 23 rule 21).
import assert from "node:assert/strict";
import { test } from "node:test";
import { hook, idOf } from "../support/before-hooks.ts";
import { appOf, codeOf, tom } from "../support/runner.ts";

const [chosen, other] = [idOf(20), idOf(21)];
/** Nobody can read any record, so each one that an input names is refused. */
const holds = () => false;

test("(S) RFC 14 rule 13: a new record gets the ID that was chosen, and it names no record", async () => {
  const { run, data } = appOf({ holds });
  const answer = await run("note.create", { id: chosen, title: "a" });
  assert.deepEqual(answer, { ok: true, output: { id: chosen, version: 1 }, hidden: false, repeated: false });
  assert.deepEqual(
    data.saved.flatMap(({ records }) => records),
    [{ collection: "note", id: chosen, title: "a" }],
  );
  // Whoever may not create hears nothing of the ID.
  const denied = { ok: false, code: "access.denied", message: "You may not do this." };
  for (const id of [chosen, "x"]) {
    assert.deepEqual(await run("note.create", { id, title: "a" }, { asker: tom }), denied);
  }
  assert.equal(data.saved.length, 1);
});

test("RFC 14 rule 13: the ID of a new record has version 7, and is neither null nor unavailable", async () => {
  const { run, data } = appOf();
  const wrong = [null, { unavailable: true }, "", chosen.replace("-7", "-4"), chosen.toUpperCase()];
  for (const id of wrong) {
    const answer = await run("note.create", { id, title: "a" });
    assert.deepEqual([codeOf(answer), "fields" in answer && answer.fields], ["input.invalid", ["id"]], String(id));
  }
  assert.equal(data.begun, 0);
});

test("RFC 23 rule 21: a hook sees the ID of a new record, and can neither change it, take it out nor bring one in", async () => {
  const outcomeOf = async (sent: object, given: object) => {
    const seen: unknown[] = [];
    const run = hook(
      "app.a",
      (_, { input }) => {
        seen.push(input["id"]);
        return { input: given };
      },
      { on: "note.create" },
    );
    const app = appOf({ more: { hooks: [run] } });
    const answer = await app.run("note.create", { title: "a", ...sent });
    const errors = app.reports.map(({ error }) => (error instanceof Error ? error.message : error));
    const titles = app.data.saved.flatMap(({ records }) => records.map((one) => one["title"]));
    return { code: codeOf(answer), seen, errors, titles };
  };
  const errors = ["app.a changed the field id. A hook cannot choose the ID of a new record."];
  const failed = { code: "action.hook_failed", errors, titles: [] };
  assert.deepEqual(await outcomeOf({ id: chosen }, { title: "b", id: other }), { ...failed, seen: [chosen] });
  assert.deepEqual(await outcomeOf({ id: chosen }, { title: "b" }), { ...failed, seen: [chosen] });
  assert.deepEqual(await outcomeOf({}, { title: "b", id: other }), { ...failed, seen: [undefined] });
  const { code, ...good } = await outcomeOf({ id: chosen }, { title: "b", id: chosen });
  assert.notEqual(code, "action.hook_failed");
  assert.deepEqual(good, { seen: [chosen], errors: [], titles: ["b"] });
});
