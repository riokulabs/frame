// RFC 39 rules 1 to 5: what is a secret of this app, and what is not.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { makeSecret, readSecret, secretOf } from "../../src/tokens/secret.ts";
import { whoAsks } from "../../src/tokens/who-asks.ts";
import { fixedKeys } from "./support/fixed-keys.ts";

const example =
  "fwt_ABEiM0RVRneImaq7zN3u_wGX8MIAAHAAgAAAAAAAAAECAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAsnXldmvZGnR_CL_KBE9yX4";
const key = new Uint8Array(32).fill(1);
const workspaceId = "0197f0c2-0000-7000-8000-000000000001";
const otherId = "0197f0c2-0000-7000-8000-000000000002";
const described = {
  id: "00112233-4455-4677-8899-aabbccddeeff",
  workspaceId,
  hash: "sha256:c41a5f9c139f31494873316e8d404f32dca7b1ab897d92ca5531ba312357757c",
  start: "fwt_ABEiM0RV",
};
const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const withCharacter = (at: number, character: string) => `${example.slice(0, at)}${character}${example.slice(at + 1)}`;

test("RFC 39 rules 1, 2 and 4: the example, made from its parts and read again", () => {
  const id = Buffer.from("00112233445546778899aabbccddeeff", "hex");
  assert.deepEqual(secretOf({ id, workspaceId, random: new Uint8Array(32).fill(2) }, key), {
    text: example,
    ...described,
  });
  assert.deepEqual(readSecret(example, [key]), described);
});

test("RFC 39 rules 2 and 3: no text with another character passes", () => {
  for (const [at, character] of [...example].entries()) {
    // Changes only the lowest bit of what the character stands for.
    const value = alphabet.indexOf(character);
    const lowest = alphabet[value ^ 1] ?? "";
    assert.equal(readSecret(withCharacter(at, lowest), [key]), undefined, `${at}`);
  }
  // Three of them have the same bytes as the example.
  const others = [...alphabet].filter((one) => one !== example.at(-1));
  assert.equal(others.length, 63);
  const passing = others.filter((one) => readSecret(withCharacter(110, one), [key]) !== undefined);
  assert.deepEqual(passing, []);
  const bytesOf = (text: string) => Buffer.from(text.slice(4), "base64url").toString("hex");
  assert.equal(others.filter((one) => bytesOf(withCharacter(110, one)) === bytesOf(example)).length, 3);
});

test("RFC 39 rules 1, 3 and 5: no other form of the text passes, and none throws", () => {
  const { text } = makeSecret(workspaceId, key);
  const bytes = "+/".repeat(53);
  for (const given of [
    ...[example.slice(0, -1), `${example}A`, `${example}=`, `${example.slice(0, -1)}=`],
    ...[` ${example}`, `${example} `, `\n${example}`, `${example}\n`, `${example.slice(0, -1)}\n`],
    ...[example.replace("fwt_", "FWT_"), example.slice(4), `Bearer ${example}`, `fwt_${bytes}+`],
    ...["", "fwt_", undefined, null, 111, [example], { length: 111 }],
    ...["A".repeat(1_000_000), `${example}${"A".repeat(1_000_000)}`],
  ]) {
    assert.equal(readSecret(given, [key]), undefined);
  }
  // `+` and `/` are the same bytes for Buffer.
  const withBoth = secretOf(
    { id: new Uint8Array(16).fill(0xfb), workspaceId, random: new Uint8Array(32).fill(0xff) },
    key,
  );
  assert.match(withBoth.text, /-.*_/);
  for (const [good, bad] of [
    ["-", "+"],
    ["_", "/"],
  ] as const) {
    const changed = `fwt_${withBoth.text.slice(4).replaceAll(good, bad)}`;
    assert.equal(readSecret(changed, [key]), undefined);
  }
  assert.ok(readSecret(withBoth.text, [key]));
  assert.match(text, /^fwt_[A-Za-z0-9_-]{107}$/);
});

test("RFC 39 rule 2: the seal holds the parts together, and another key makes another seal", () => {
  const [one, other] = [makeSecret(workspaceId, key), makeSecret(otherId, key)];
  const bytesOf = ({ text }: { text: string }) => Buffer.from(text.slice(4), "base64url");
  const mixed = (from: number, to: number) => {
    const bytes = bytesOf(one);
    bytesOf(other).copy(bytes, from, from, to);
    return `fwt_${bytes.toString("base64url")}`;
  };
  for (const [part, from, to] of [
    ["what it is found by", 0, 16],
    ["the workspace", 16, 32],
    ["the random bytes", 32, 64],
    ["the seal", 64, 80],
  ] as const) {
    assert.equal(readSecret(mixed(from, to), [key]), undefined, part);
  }
  assert.deepEqual(readSecret(mixed(0, 80), [key])?.workspaceId, otherId);
  assert.equal(readSecret(one.text, [new Uint8Array(32).fill(3)]), undefined);
  // The whole HMAC has 32 bytes, and only its beginning counts.
  const front = bytesOf(one).subarray(0, 64);
  const end = createHmac("sha256", key).update(front).digest().subarray(16);
  assert.equal(readSecret(`fwt_${Buffer.concat([front, end]).toString("base64url")}`, [key]), undefined);
});

test("RFC 39 rule 1: every secret has random bytes of its own, in both parts", () => {
  const made = Array.from({ length: 1000 }, () => makeSecret(workspaceId, key));
  const randomOf = ({ text }: { text: string }) => Buffer.from(text.slice(4), "base64url").toString("hex", 32, 64);
  assert.deepEqual([new Set(made.map(({ id }) => id)).size, new Set(made.map(randomOf)).size], [1000, 1000]);
  for (const { id } of made) {
    assert.match(id, /^.{8}-.{4}-4.{3}-[89ab].{3}-.{12}$/); // Version 4, which each database takes.
  }
  for (const { text, ...rest } of made.slice(0, 10)) {
    assert.deepEqual(readSecret(text, [key]), rest);
    assert.equal(rest.workspaceId, workspaceId);
  }
});

test("RFC 39 rule 2: a key without 32 bytes throws, and the text shows neither key nor secret", () => {
  for (const size of [0, 16, 31, 33, 64]) {
    const wrong = new Uint8Array(size).fill(7);
    const refused = {
      name: "TypeError",
      message: `The key for the secrets of tokens has ${size} bytes in place of 32.`,
    };
    assert.throws(() => makeSecret(workspaceId, wrong), refused);
    assert.throws(() => readSecret(example, [wrong]), refused);
    // Also when the text is none, or a server without a key would look as if it had one.
    assert.throws(() => readSecret("", [wrong]), refused);
  }
  for (const wrong of ["", "acme", workspaceId.slice(1), `${workspaceId}00`, workspaceId.replaceAll("-", "")]) {
    assert.throws(() => makeSecret(wrong, key), { message: "A secret needs the ID of a workspace." });
  }
});

test("(S) S-055.1 a token whose key was ended while its request waited in line counts no more", async () => {
  const nowhere = {} as never;
  const [before, now] = [fixedKeys(key), fixedKeys(new Uint8Array(32).fill(9))];
  const read = { secret: readSecret(example, before.counting), by: before.counting };
  assert.deepEqual(await whoAsks(nowhere, now, example, read), { code: "auth.required" });
  // With the same keys it counts, and only the database can say more. Here it is none.
  await assert.rejects(whoAsks(nowhere, before, example, read), TypeError);
});
