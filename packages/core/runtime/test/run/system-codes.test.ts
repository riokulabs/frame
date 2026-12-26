import assert from "node:assert/strict";
import { test } from "node:test";
import { codesIn } from "../../src/run/system-codes.ts";

test("RFC 55 rule 57: the codes of an error and of 5 causes below it are found, whatever was thrown", () => {
  const taken = Object.assign(new Error("a"), { code: "EADDRINUSE" });
  const under = (levels: number) =>
    Array.from({ length: levels }).reduce<Error>((cause) => new Error("b", { cause }), taken);
  const circle = Object.assign(new Error("c"), { code: 7 });
  circle.cause = circle;
  const trap = {
    get code() {
      throw new Error("d");
    },
  };
  assert.deepEqual([taken, under(5), under(6), circle, trap, "text", null].map(codesIn), [
    ["EADDRINUSE"],
    ["EADDRINUSE"],
    ...[[], [], [], [], []],
  ]);
});
