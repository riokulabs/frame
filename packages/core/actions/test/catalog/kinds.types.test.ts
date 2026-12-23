import assert from "node:assert/strict";
import { test } from "node:test";
import type { Kinds } from "@unpublished/contracts";
import type { ValueShape } from "@unpublished/schema";

type Same<A, B> = [A, B] extends [B, A] ? true : never;

test("RFC 14: checkValue knows each type that an input can have, and no other", () => {
  // The compiler refuses this line when a type is only in one of the two.
  const isSame: Same<ValueShape["type"], Exclude<keyof Kinds, "number" | "state">> = true;
  assert.ok(isSame);
});
