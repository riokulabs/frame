// The keys that come from `core.appKey` (RFC 27 rule 25). The expected values were worked out with OpenSSL and Python.
import assert from "node:assert/strict";
import { createHmac, hkdfSync } from "node:crypto";
import { test } from "node:test";
import { inspect } from "node:util";
import type { Secret } from "@unpublished/contracts";
import { loadApp } from "@unpublished/kernel";
import { appKeysOf, keysFor, type PurposeKey } from "../../src/run/page-key.ts";
import { appWith } from "../support/example-app.ts";

const newer = "the newer key of this app, 32 bytes and more";
const older = "der ältere Schlüssel dieser App, 32 Byte lang";

/** `core.appKey` as an app gets it, from a variable. */
async function appKeyOf(text: string): Promise<Secret> {
  const config = { app: "helpdesk", plugins: [], settings: { core: { appKey: "env:APP_KEY" } } };
  const outcome = await loadApp(
    await appWith({}),
    { APP__CORE__ENVIRONMENT: "development", APP_KEY: text },
    { config },
  );
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.app.core.get<Secret>("appKey");
}

/** What `data` would make of the key for the workspace `w1`. The key itself cannot be read. */
async function forWorkspace({ key }: PurposeKey): Promise<string> {
  const info = new TextEncoder().encode("w1");
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info },
    key,
    256,
  );
  return Buffer.from(bits).toString("hex");
}

test("RFC 27 rule 25: each purpose has a key of its own", async () => {
  const appKeys = [await appKeyOf(newer)];
  const keys = [...(await keysFor("page-mark", appKeys)), ...(await keysFor("second-purpose", appKeys))];
  assert.deepEqual(await Promise.all(keys.map(forWorkspace)), [
    "f5a8d5ab56c450fa46ce90b9cc499dcdaa871b4bc6a49a75f98cb7bfaa16fbaf",
    "5d5d823b4e418ec3a2320391624ae471a687af28e98c36185516f86e51d475a5",
  ]);
  assert.deepEqual(
    keys.map(({ mark }) => mark),
    ["a658db21", "a658db21"],
  );
});

test("RFC 27 rule 25: a key can also be bytes, and one that is too short is no problem of the settings", async () => {
  // Whether a key is long enough is looked at elsewhere (RFC 31 rule 6).
  const appKeys = [Uint8Array.from({ length: 32 }, (_, index) => index), await appKeyOf("a".repeat(31))];
  const [ofBytes, ofShort] = await keysFor("page-mark", appKeys);
  assert.equal(ofBytes?.mark, "b2d71b2f");
  assert.equal(
    ofBytes && (await forWorkspace(ofBytes)),
    "6a2f782526b2e0794d4fb768b9c5862164fe5edcdc841b117a9aa5332aa77e7f",
  );
  assert.match(ofShort?.mark ?? "", /^[0-9a-f]{8}$/u);
});

test("RFC 20 rule 28: core.appKey is a secret, so its value may not stand in the configuration", async () => {
  const config = { app: "helpdesk", plugins: [], settings: { core: { appKey: newer } } };
  const outcome = await loadApp(await appWith({}), { APP__CORE__ENVIRONMENT: "development" }, { config });
  assert.deepEqual(outcome.ok ? [] : outcome.problems.map(({ code }) => code), ["settings.invalid_value"]);
  assert.ok(!JSON.stringify(outcome).includes(newer));
});

test("RFC 27 rule 25: with two keys, both are there with their marks, and the newer one is first", async () => {
  const keys = await keysFor("page-mark", [await appKeyOf(newer), await appKeyOf(older)]);
  assert.deepEqual(
    keys.map(({ mark }) => mark),
    ["a658db21", "c365abff"],
  );
  assert.deepEqual(await Promise.all(keys.map(forWorkspace)), [
    "f5a8d5ab56c450fa46ce90b9cc499dcdaa871b4bc6a49a75f98cb7bfaa16fbaf",
    "fa2829d9b989e2aff3b48aec48d2ae9364eb417a821a87ecf84bf4b403d10ddc",
  ]);
});

test("RFC 27 rule 25: nothing shows core.appKey or a key that was made from it", async () => {
  const appKey = await appKeyOf(newer);
  const [made] = await keysFor("page-mark", [appKey]);
  assert.ok(made);
  const secrets = [
    ...[newer, Buffer.from(newer).toString("hex"), Buffer.from(newer).toString("base64")],
    ...[
      "12a7af82ee1c44f202ca1d4b516d94dd5ce1a85f864538985d3427a8eea859fa",
      "Eqevgu4cRPICyh1LUW2U3VzhqF+GRTiYXTQnqO6oWfo=",
    ],
  ];
  const error = new Error(`${made.key} ${appKey}`, { cause: { made, appKey } });
  for (const shown of [
    inspect({ made, appKey }, { depth: 9, showHidden: true }),
    JSON.stringify({ made, appKey }),
    inspect(error),
  ]) {
    assert.deepEqual(
      secrets.filter((secret) => shown.includes(secret)),
      [],
      shown,
    );
  }
  await assert.rejects(crypto.subtle.exportKey("raw", made.key), { name: /^(InvalidAccessError|NotSupportedError)$/ });
});

test("(S) RFC 52 rules 5 and 10: tries and known browsers have a key for HMAC each, made with these purposes", async () => {
  const folder = await appWith({});
  const config = { app: "helpdesk", plugins: [], settings: { core: { appKey: "env:APP_KEY" } } };
  const loaded = await loadApp(folder, { APP__CORE__ENVIRONMENT: "development", APP_KEY: newer }, { config });
  assert.ok(loaded.ok);
  const { accountKeys } = (await appKeysOf(folder, loaded.app)).keys;
  for (const [key, purpose] of [
    [accountKeys.tries, "tries"],
    [accountKeys.known, "known-browser"],
  ] as const) {
    const signed = Buffer.from(await crypto.subtle.sign("HMAC", key, Buffer.from("text")));
    const own = new Uint8Array(hkdfSync("sha256", newer, "", purpose, 32));
    assert.equal(signed.toString("hex"), createHmac("sha256", own).update("text").digest("hex"));
    assert.equal(key.extractable, false);
  }
});
