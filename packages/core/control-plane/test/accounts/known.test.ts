// The cookie of a known browser (RFC 52 rules 10 and 11).
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { browserIn, newKnown } from "../../src/accounts/known.ts";

const bytes = Buffer.alloc(32, 7);
const key = await crypto.subtle.importKey("raw", bytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
const [ana, hash] = ["ana@example.com", "hash of Ana"];
/** SHA-256 of `hash of Ana`, worked out with sha256sum. */
const digestOfHash = "565d71881a7e314c52188b2388d8260de46237fead325c01688879c16e1a2b8e";
const now = Date.UTC(2027, 0, 1);
const ninetyDays = 90 * 24 * 60 * 60 * 1000;

/** A value put together here, by the text of rule 10. */
function knownFor(random: string, end: number, address = ana): string {
  const open = Buffer.from(random + end.toString(16).padStart(16, "0"), "hex");
  const content = Buffer.concat([open, Buffer.from(digestOfHash, "hex"), Buffer.from(address, "utf8")]);
  return Buffer.concat([open, createHmac("sha256", bytes).update(content).digest()]).toString("base64url");
}
const random = "000102030405060708090a0b0c0d0eff";

test("(S) RFC 52 rule 10: 16 random bytes, 8 with the end, and the HMAC over these, the hash and the address", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now });
  const value = await newKnown(key, ana, hash);
  const made = Buffer.from(value, "base64url");
  assert.deepEqual([made.length, value.length], [56, 75]);
  assert.equal(value, knownFor(made.toString("hex", 0, 16), now + ninetyDays));
  assert.notEqual(await newKnown(key, ana, hash), value);
});

test("(S) RFC 52 rule 11: a browser is known by its random bytes, until the time has come", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now });
  const browser = Buffer.from(random, "hex").toString("base64url");
  assert.equal(await browserIn(key, knownFor(random, now + 1), ana, hash), browser);
  assert.equal(await browserIn(key, knownFor(random, now), ana, hash), undefined);
});

test("(S) RFC 52 rule 11: another address, another password, no user, and each changed character count as none", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now });
  const value = knownFor(random, now + ninetyDays);
  assert.ok(await browserIn(key, value, ana, hash));
  assert.equal(await browserIn(key, value, "ben@example.com", hash), undefined);
  assert.equal(await browserIn(key, value, ana, "hash of a new one"), undefined);
  assert.equal(await browserIn(key, value, ana, undefined), undefined);
  for (let index = 0; index < value.length; index += 1) {
    const other = value[index] === "A" ? "B" : "A";
    const changed = value.slice(0, index) + other + value.slice(index + 1);
    assert.equal(await browserIn(key, changed, ana, hash), undefined, `${index}`);
  }
  for (const wrong of ["", "x", value.slice(0, -1), `${value}A`, `${value}=`, ` ${value}`]) {
    assert.equal(await browserIn(key, wrong, ana, hash), undefined, wrong);
  }
});

test("(S) RFC 52 rule 10: the end of one never becomes the address of another: 5ana@… and ana@… share no HMAC", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now });
  const sealOf = (value: string) => Buffer.from(value, "base64url").toString("hex", 24);
  const [first, second] = [now + 5, now + 55].map((end) => [knownFor(random, end), knownFor(random, end, `5${ana}`)]);
  assert.equal(new Set([...(first ?? []), ...(second ?? [])].map(sealOf)).size, 4);
  assert.equal(await browserIn(key, first?.[0] ?? "", `5${ana}`, hash), undefined);
  assert.equal(await browserIn(key, second?.[1] ?? "", ana, hash), undefined);
});
