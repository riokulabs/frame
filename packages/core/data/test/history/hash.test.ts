import assert from "node:assert/strict";
import { test } from "node:test";
import { asKept, hashOfChange, type Kept } from "../../src/history/history.ts";

// Every hash here was worked out by a program in another language, from a text written by hand.
const salt = "00112233445566778899aabbccddeeff";
const long = "ü".repeat(4096);
const digest = "sha256:1bf8355472904449e9f3d986c3f492c15e838c3ef222e9568e576fb510723475";

test("RFC 24 rule 37: the hash is made from the salt, the old and the new value", () => {
  const expected: readonly (readonly [string, Kept, Kept, string])[] = [
    // The example of the rule.
    [salt, { value: "low" }, { value: "high" }, "c7c5a000a26128c090f24f175b4505f29b899ac7ae6b798eb1a4c8e0f45b6a8b"],
    [salt, { value: "high" }, { value: "low" }, "6ba271a0ed49f2fdc38ae0adf8a171c448f66f87ff3867039f90248a210ee128"],
    [salt, { value: "low" }, { value: null }, "ac77dd9a0ef0563615758551c99ff5f6d4c3bee1cb124dcce96c81de44ea0ec1"],
    // The database may give the names of an object in another order.
    [
      salt,
      { value: null },
      { value: { currency: "EUR", amount: "12.50" } },
      "84fd4cb6a020eca701af54dfa3c20bea4b6bf4da8cfbeb9ad113f381cc4c6e24",
    ],
    [
      salt,
      { value: 'Grüße "\u{1f600}"' },
      { large: digest },
      "4c7f539b04d804024b19bdf7dee72752b18e8cd157165f1e593720b95be3e9bb",
    ],
    [salt, { large: digest }, { value: "low" }, "ba8200307cbb97658631bfa4f9c8be218812c9a6bd77c9c00e548f69a00cf204"],
    // A value that only looks like the name of a large one.
    [
      salt,
      { value: { large: digest } },
      { value: "low" },
      "d3077695cb329d05268e8c3896b53469068ece02967971f277d62a28e181d8eb",
    ],
    // Rule 38: whoever does not know the salt cannot find out the values by trying.
    [
      salt.replace("0011", "ff11"),
      { value: "low" },
      { value: "high" },
      "0554d84a62e7f0c7e1dca77bcecc60283ed768349b0a43642a2c0ea7a1cd0477",
    ],
  ];
  for (const [key, old, now, hash] of expected) {
    assert.equal(hashOfChange(key, old, now), `sha256:${hash}`);
  }
});

test("RFC 24 rules 37 and 49: only a value of more than 8,192 bytes stands in the history by its hash", () => {
  // The quotation marks count too, and each "ü" has two bytes.
  const longest = "ü".repeat(4095);
  assert.deepEqual(asKept(longest), { value: longest });
  assert.deepEqual(asKept(`${longest}a`), {
    large: "sha256:77f73f63e51d8564c112bb2d43db88a4b25f694066827326ddc0540af4d8dabe",
  });
  assert.deepEqual(asKept(long), { large: digest });
  assert.deepEqual(asKept({ large: digest }), { value: { large: digest } });
  assert.deepEqual(asKept(null), { value: null });
});
