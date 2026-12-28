// The start of a seal, which no two of one key may share. No server is asked.
import assert from "node:assert/strict";
import { test } from "node:test";
import { seal, startsAtOnce, unseal } from "../src/seal.ts";

test("(S) S-055.1 no two marks have the same start, also when new ones are drawn in between, or they could be read", async () => {
  const key = new Uint8Array(32).fill(7);
  const from = await globalThis.crypto.subtle.importKey("raw", key, "HKDF", false, ["deriveBits"]);
  const place = { from, workspaceId: "019b0000-0000-7000-8000-00000000000a", bound: "list" };
  const many = 3 * startsAtOnce + 1;
  const marks = await Promise.all(Array.from({ length: many }, (_, at) => seal(`secret ${at}`, place)));
  const starts = new Set(marks.map((mark) => Buffer.from(mark, "base64url").subarray(0, 12).toString("hex")));
  assert.deepEqual([starts.size, starts.has("0".repeat(24))], [many, false]);
  const opened = await Promise.all(marks.map((mark) => unseal(mark, place)));
  assert.deepEqual(
    opened,
    Array.from({ length: many }, (_, at) => `secret ${at}`),
  );
});
