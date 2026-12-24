import assert from "node:assert/strict";
import { hkdfSync, type webcrypto } from "node:crypto";
import { test } from "node:test";
import { aboutOf, networkOf } from "../../src/accounts/limits.ts";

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

test("(S) RFC 52 rule 4: of an address of IPv6 only the first 64 bits count, however it is written", () => {
  const same = [
    "2001:db8:0:7::1",
    "2001:db8:0:7:ffff:ffff:ffff:ffff",
    "2001:0DB8:0000:0007:1::",
    "2001:db8:0:7:1:2:3:4",
  ];
  assert.deepEqual(new Set(same.map(networkOf)), new Set(["2001:db8:0:7::/64"]));
  for (const other of ["2001:db8:0:8::1", "2001:db8:7::1", "2001:db8::7", "::1"]) {
    assert.notEqual(networkOf(other), "2001:db8:0:7::/64", other);
  }
  assert.deepEqual(["::1", "::", "1::"].map(networkOf), ["0:0:0:0::/64", "0:0:0:0::/64", "1:0:0:0::/64"]);
  assert.deepEqual(["198.51.100.7", "198.51.100.8", ""].map(networkOf), ["198.51.100.7", "198.51.100.8", ""]);
});
