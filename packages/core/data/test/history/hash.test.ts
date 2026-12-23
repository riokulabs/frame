import assert from "node:assert/strict";
import { test } from "node:test";
import type { Json } from "@unpublished/contracts";
import { asKept, hashOfChange } from "../../src/history/history.ts";

// Every hash here was worked out by a program in another language, from a text written by hand.
const salt = "00112233445566778899aabbccddeeff";
const long = "ü".repeat(4096);
const digest = "sha256:1bf8355472904449e9f3d986c3f492c15e838c3ef222e9568e576fb510723475";

test("RFC 24 rule 37: the hash is made from the salt, the old and the new value", () => {
  const expected: readonly (readonly [string, Json, Json, string])[] = [
    [salt, "open", "closed", "f4dc972ccbe0713272c4b9f226b1723ee0cf09d19e04e68106e3fa20681eb7f5"],
    [salt, "closed", "open", "78152ee62443368f19f8bae1f545584df68f4c1c557ec71fb0293210ce0a11e4"],
    [salt, "open", null, "958abf4e80019da37174d14d81ab21858aeebea9a6a0f703cd589b4921e81585"],
    // The database may give the names of an object in another order.
    [
      salt,
      null,
      { currency: "EUR", amount: "12.50" },
      "94c8103032ef76930b8a56a9e4b7937cb6ae18401c79c70eab4c4fa666ca7504",
    ],
    [salt, 'Grüße "\u{1f600}"', { large: digest }, "c4aa85cd851b64a90f5e2e36e5282e72db923e60e71d8a1d851f41fcbb2afcc7"],
    // The same, given as the value itself.
    [salt, 'Grüße "\u{1f600}"', long, "c4aa85cd851b64a90f5e2e36e5282e72db923e60e71d8a1d851f41fcbb2afcc7"],
    // Rule 38: whoever does not know the salt cannot find out the values by trying.
    [
      salt.replace("0011", "ff11"),
      "open",
      "closed",
      "878c9555b0ba08c315806db7cc61f0eda12096c2248de7d5361597be7385c120",
    ],
  ];
  for (const [key, old, now, hash] of expected) {
    assert.equal(hashOfChange(key, old, now), `sha256:${hash}`);
  }
});

test("RFC 24 rules 37 and 49: only a value of more than 8,192 bytes stands in the history by its hash", () => {
  // The quotation marks count too, and each "ü" has two bytes.
  const longest = "ü".repeat(4095);
  assert.equal(asKept(longest), longest);
  assert.deepEqual(asKept(`${longest}a`), {
    large: "sha256:77f73f63e51d8564c112bb2d43db88a4b25f694066827326ddc0540af4d8dabe",
  });
  assert.deepEqual(asKept(long), { large: digest });
  assert.equal(asKept(null), null);
});
