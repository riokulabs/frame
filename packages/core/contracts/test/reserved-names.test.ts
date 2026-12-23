import assert from "node:assert/strict";
import { test } from "node:test";
import { isUsedByJavaScript } from "@unpublished/contracts";

test("RFC 13 rule 18: which names JavaScript itself uses", () => {
  const cases: [name: string, isUsed: boolean][] = [
    ["constructor", true],
    ["hasOwnProperty", true],
    ["isPrototypeOf", true],
    ["propertyIsEnumerable", true],
    ["prototype", true],
    ["toLocaleString", true],
    ["toString", true],
    ["valueOf", true],
    ["tostring", false],
    ["constructors", false],
    ["value", false],
  ];
  for (const [name, isUsed] of cases) {
    assert.equal(isUsedByJavaScript(name), isUsed, name);
  }
});
