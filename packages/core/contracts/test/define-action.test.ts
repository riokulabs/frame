import assert from "node:assert/strict";
import { test } from "node:test";
import * as contracts from "@unpublished/contracts";

const { defineAction, flag, id, state, string, target } = contracts;

test("RFC 14 rule 2: the helpers only return what they were given", () => {
  assert.deepEqual(string({ max: 5, required: true }), { type: "string", settings: { max: 5, required: true } });
  assert.deepEqual(string(), { type: "string", settings: {} });
  assert.deepEqual(flag(), { type: "boolean", settings: { default: false } });
  assert.deepEqual(id("message"), { type: "id", settings: { collection: "message" } });
  assert.deepEqual(id("message", { required: true }), {
    type: "id",
    settings: { collection: "message", required: true },
  });
  assert.deepEqual(target("ticket"), { type: "id", settings: { collection: "ticket", target: true } });
  assert.deepEqual(state("ticket.status"), { type: "state", settings: { field: "ticket.status" } });
});

test("RFC 14 rules 2 and 3: nonsense throws nothing, and no getter runs", () => {
  const { choice, decimal, integer, text } = contracts as unknown as Record<string, (...given: unknown[]) => unknown>;
  const define = defineAction as (name: unknown, code: unknown) => object;
  for (const nonsense of [null, undefined, 5, "x", [], () => {}]) {
    assert.doesNotThrow(() => define(nonsense, nonsense));
    for (const helper of [choice, decimal, integer, text, id, target, state] as ((...given: unknown[]) => unknown)[]) {
      assert.doesNotThrow(() => helper?.(nonsense, nonsense));
    }
  }
  assert.deepEqual(define("a.b", null), { kind: "action", name: "a.b" });
  let runs = 0;
  const trap = (key: string) => Object.defineProperty({}, key, { enumerable: true, get: () => (runs += 1) });
  const defined = define("a.b", trap("summary"));
  assert.equal(typeof Object.getOwnPropertyDescriptor(defined, "summary")?.get, "function");
  id("message", trap("required"));
  text?.(trap("required"));
  assert.equal(runs, 0);
});
