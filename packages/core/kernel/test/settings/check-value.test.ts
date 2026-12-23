import assert from "node:assert/strict";
import { test } from "node:test";
import { checkValue, type ValueSetting } from "../../src/settings/check-value.ts";

test("RFC 10 rule 26: a value that does not fit is answered with what is allowed", () => {
  const plain = 'that does not start with "env:" or "file:"';
  for (const [setting, allowed] of [
    [{ type: "string" }, `a text ${plain}`],
    [{ type: "string", minLength: 1 }, `a text of at least 1 character ${plain}`],
    [{ type: "string", maxLength: 2 }, `a text of at most 2 characters ${plain}`],
    [{ type: "string", minLength: 1, maxLength: 2 }, `a text of 1 to 2 characters ${plain}`],
    [{ type: "string", enum: ["a", "b\n"] }, 'a text, one of "a", "b\\n"'],
    [{ type: "number" }, "a number"],
    [{ type: "number", minimum: 0.5 }, "a number of at least 0.5"],
    [{ type: "integer", maximum: 5 }, "a whole number of at most 5"],
    [{ type: "integer", minimum: 1, maximum: 5 }, "a whole number from 1 to 5"],
    [{ type: "boolean" }, "true or false"],
    [{ type: "array", items: { type: "boolean" } }, "a list"],
    [{ type: "array", items: { type: "boolean" }, minItems: 2 }, "a list of at least 2 entries"],
    [{ type: "array", items: { type: "boolean" }, maxItems: 1 }, "a list of at most 1 entry"],
  ] satisfies [ValueSetting, string][]) {
    assert.deepEqual(checkValue(setting, null), [{ allowed }]);
  }
  assert.deepEqual(checkValue({ type: "array", items: { type: "boolean" } }, [true, 1]), [
    { item: 1, allowed: "true or false" },
  ]);
});
