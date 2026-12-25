import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { readSignIn, sealSignIn } from "../../src/accounts/sign-in-seal.ts";

const key = new Uint8Array(32).fill(7);
const other = new Uint8Array(32).fill(8);
const secret = "the secret.of a sign-in";

test("(S) the seal of a sign-in counts for this secret, this key and this purpose alone", () => {
  const text = sealSignIn(secret, key);
  assert.deepEqual(readSignIn(text, [key]), { secret, isSealed: true });
  assert.deepEqual(readSignIn(text, [other, key]), { secret, isSealed: true });
  const plain = createHmac("sha256", key).update(secret).digest().subarray(0, 16).toString("base64url");
  // The last character has bits that mean nothing. Only one way to write them counts.
  const last = text.at(-1) === "A" ? "B" : String.fromCharCode((text.at(-1) ?? "").charCodeAt(0) + 1);
  for (const one of [secret, "", ".", `${text}A`]) {
    assert.deepEqual(readSignIn(one, [key]), { secret: one, isSealed: false }, one);
  }
  // A key can have ended, and that signs nobody out: the hash of the secret in front decides, as for one without a seal.
  const fitsNone = [`${secret}.${plain}`, `${text.slice(0, -1)}${last}`, sealSignIn(secret, other)];
  for (const one of fitsNone) {
    assert.deepEqual(readSignIn(one, [key]), { secret, isSealed: false }, one);
  }
  assert.deepEqual(readSignIn(`x${text}`, [key]), { secret: `x${secret}`, isSealed: false });
});
