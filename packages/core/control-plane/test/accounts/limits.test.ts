import assert from "node:assert/strict";
import { hkdfSync, type webcrypto } from "node:crypto";
import { test } from "node:test";
import { aboutOf } from "../../src/accounts/limits.ts";

/** As RFC 27 rule 25 makes it, but with another function than the framework. */
const keyOf = (appKey: string): Promise<webcrypto.CryptoKey> => {
  const bytes = new Uint8Array(hkdfSync("sha256", appKey, "", "tries", 32));
  return crypto.subtle.importKey("raw", bytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
};
const [one, other] = ["0123456789abcdef0123456789abcdef", "another key of 32 bytes or more.."];

// Worked out apart from this code, in another language.
test("(S) RFC 52 rule 5: the text for the table shows no address, and is another one for each count and each core.appKey", async () => {
  const texts = {
    account: await aboutOf(await keyOf(one), "account", "ana@example.com"),
    signUp: await aboutOf(await keyOf(one), "sign-up", "ana@example.com"),
    otherKey: await aboutOf(await keyOf(other), "account", "ana@example.com"),
  };
  assert.deepEqual(texts, {
    account: "ojJ3T6RrlAWMwye-fuNhEzxls-ot7LNWv_YEnvrXwdM",
    signUp: "Hv1mf3DHon9W5Vo1tMVi6PeXbK-J69ZnLvlo3FieRhI",
    otherKey: "kJXUhERUCRVrrDq-tXF1g-cDwAAy7O-ABe4A3aD22RE",
  });
});
