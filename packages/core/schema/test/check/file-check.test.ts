import assert from "node:assert/strict";
import { test } from "node:test";
import { FileCheck } from "../../src/check/file-check.ts";

test("RFC 13 rule 29: absent keys of an object are sorted, also when they are asked for in two calls", () => {
  const field = { colour: 1 };
  const places = [["fields"], ["fields", 0], ["fields", 0, "colour"]];
  const file = new FileCheck("schema/a.json", { value: { fields: [field] }, places, repeated: [] });
  file.refuse("schema.unknown_key", [["fields", 0, "colour"]], "Unknown.", "take it out.");
  file.need(["fields", 0], field, { name: "a text", type: "a text" });
  file.need(["fields", 0], field, { initial: "a text", states: "a list" });
  assert.deepEqual(
    file.finish().map(({ message }) => message.split(" ")[0]),
    ['"initial"', '"name"', '"states"', '"type"', "Unknown."],
  );
});
