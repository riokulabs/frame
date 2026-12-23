// What the caller hears of an input that does not fit (RFC 14 rules 37 to 39, RFC 37 rule 16).
import assert from "node:assert/strict";
import { test } from "node:test";
import { choice, defineAction, integer, string } from "@unpublished/contracts";
import { ana, appOf } from "../support/runner.ts";

const input = {
  title: string({ required: true }),
  priority: choice({ options: ["low", "normal", "high"] }),
  count: integer({ min: 1, max: 9 }),
};
const rate = defineAction("note.rate", { summary: "Test", input, output: {}, risk: "low", run: async () => ({}) });
const app = appOf({ definitions: [rate] });
const refused = { ok: false, code: "input.invalid", message: "The input does not fit the action." };

test("RFC 37 rule 16: each field says what was expected, and no value that was sent is in the answer", async () => {
  const sent = { title: null, priority: "marked", count: "marked", other: "marked" };
  const expected = {
    ...refused,
    fields: ["title", "priority", "count", "other"],
    faults: [
      { field: "title", expected: "a value that is not null" },
      { field: "priority", expected: 'one of these: "low", "normal", "high"' },
      { field: "count", expected: "a whole number from 1 to 9" },
      { field: "other", expected: "no field with this name" },
    ],
  };
  assert.deepEqual(await app.run("note.rate", sent), expected);
  const asked = { workspaceId: "A", asker: ana, cause: "request", action: "note.rate", input: sent } as const;
  assert.deepEqual(await app.runner.dryRun(asked), expected);
});

test("RFC 14 rule 37: an input that is no object is one fault, about no field", async () => {
  assert.deepEqual(await app.run("note.rate", "marked"), {
    ...{ ...refused, fields: [] },
    faults: [{ field: "", expected: "an object with the fields of this action" }],
  });
});

test("RFC 14 rule 38: 20 faults are named, and more says that there are others", async () => {
  const wrong = (count: number) =>
    Object.fromEntries([["title", "a"], ...Array.from({ length: count }, (_, at) => [`no${at}`, "marked"] as const)]);
  const answerTo = async (count: number) => {
    const answer = await app.run("note.rate", wrong(count));
    assert.ok(!answer.ok);
    return [answer.faults?.length, "more" in answer, answer.more];
  };
  assert.deepEqual(await answerTo(20), [20, false, undefined]);
  assert.deepEqual(await answerTo(21), [20, true, true]);
});
