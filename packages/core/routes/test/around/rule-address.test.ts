import assert from "node:assert/strict";
import { test } from "node:test";
import type { RouteAddress } from "../../src/address.ts";
import { canCover, covers, readRuleAddress } from "../../src/around/rule-address.ts";

const listOf: RouteAddress = { method: "GET", parts: [{ placeholder: "area" }, { word: "list" }] };

test("a rule covers its address and all below it by what somebody asked for, not by how the route is written", () => {
  const coveredBy = (text: string) => {
    const result = readRuleAddress(text);
    assert.ok("address" in result, text);
    const asked = ["internal", "public"].map((area) => covers(result.address, listOf, [area, "list"]));
    return [canCover(result.address, listOf), ...asked];
  };
  assert.deepEqual(coveredBy("*"), [true, true, true]);
  assert.deepEqual(coveredBy("/internal/*"), [true, true, false]);
  assert.deepEqual(coveredBy("GET /internal/list/*"), [true, true, false]);
  assert.deepEqual(coveredBy("/:any/list"), [true, true, true]);
  assert.deepEqual(coveredBy("/internal"), [false, false, false]);
  assert.deepEqual(coveredBy("/internal/other/*"), [false, false, false]);
  assert.deepEqual(coveredBy("DELETE *"), [false, false, false]);
});
