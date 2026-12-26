import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { type CheckedMessage, checkSignature, type KnownScheme } from "../../src/signed/check-signature.ts";
import { schemeFrom, schemes } from "../../src/signed/schemes.ts";
import { signedHeaders } from "../../src/signed/sign-message.ts";

const { stripe = assert.fail(), standardWebhooks = assert.fail() } = schemes;
const made = (form: object): KnownScheme => {
  const result = schemeFrom(form);
  return "scheme" in result ? result.scheme : assert.fail(result.what);
};
const github = made({ header: "X-Hub-Signature-256", prefix: "sha256=", encoding: "hex" });
const seconds = 1_614_265_330;

function check(
  scheme: KnownScheme,
  secret: string,
  headers: Readonly<Record<string, string>>,
  body: string | Uint8Array,
  now = seconds * 1_000,
) {
  const key = scheme.keyFrom(secret) ?? assert.fail("no key");
  const message: CheckedMessage = { header: (name) => headers[name], body: Buffer.from(body), now };
  const result = checkSignature(scheme, key, message);
  return result.ok ? (result.id ?? "right") : result.why;
}

// The values that the senders have published. Nothing here calculates them.
const everybody = "It's a Secret to Everybody";
const ofGithub = { "x-hub-signature-256": "sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17" };
const whsec = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";
const body = '{"test": 2432232314}';
const standard = {
  "webhook-id": "msg_p5jXN8AQM9LWM0D4loKWxJek",
  "webhook-timestamp": String(seconds),
  "webhook-signature": "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=",
};

test("(S) the published examples are right, and with any other byte, secret or header they are not", () => {
  assert.equal(check(github, everybody, ofGithub, "Hello, World!"), "right");
  assert.equal(check(standardWebhooks, whsec, standard, body), "msg_p5jXN8AQM9LWM0D4loKWxJek");
  assert.equal(check(standardWebhooks, whsec, standard, JSON.stringify(JSON.parse(body))), "wrong");
  assert.equal(check(github, "another", ofGithub, "Hello, World!"), "wrong");
  assert.equal(check(github, everybody, {}, "Hello, World!"), "missing");
  for (const changed of [{ "webhook-id": "msg_other" }, { "webhook-timestamp": String(seconds + 1) }]) {
    assert.equal(check(standardWebhooks, whsec, { ...standard, ...changed }, body), "wrong");
  }
  for (const missing of [
    { "webhook-id": "a.b" },
    { "webhook-timestamp": `0${seconds}` },
    { "webhook-signature": "" },
  ]) {
    assert.equal(check(standardWebhooks, whsec, { ...standard, ...missing }, body), "missing");
  }
});

test("(S) one right signature among several is enough, and none counts for more than 5 minutes", () => {
  const right = createHmac("sha256", "s1").update(`${seconds}.${body}`).digest("hex");
  const other = "0".repeat(64);
  const sent = (...signatures: string[]) => ({
    "stripe-signature": [`t=${seconds}`, ...signatures.map((one) => `v1=${one}`), `v0=${right}`].join(","),
  });
  assert.equal(check(stripe, "s1", sent(other, right), body), "right");
  assert.equal(check(stripe, "s1", sent(other, "x"), body), "wrong");
  for (const [away, expected] of [
    [300_000, "right"],
    [300_001, "too old"],
    [-300_001, "too old"],
  ] as const) {
    assert.equal(check(stripe, "s1", sent(right), body, seconds * 1_000 + away), expected, String(away));
  }
});

test("(S) a signature that could be read in two ways, or whose secret is no key, is a mistake", () => {
  const form = { header: "x-signature", encoding: "hex" };
  const time = { ...form, time: "x-time" };
  const wrong: readonly object[] = [
    { ...form, encoding: "latin1" },
    { ...form, algorithm: "sha1" },
    { ...form, header: "x signature" },
    { ...form, signs: "{time}.{body}" },
    { ...form, signs: "v0" },
    { ...form, signs: "{body}.{body}" },
    time,
    { ...time, signs: "{time}{body}" },
    { ...time, signs: "{time}-{body}" },
    { ...time, id: "x-id", signs: "{id}0{time}.{body}" },
  ];
  for (const one of wrong) {
    assert.ok("what" in schemeFrom(one), JSON.stringify(one));
  }
  assert.ok("scheme" in schemeFrom({ ...time, signs: "v0:{time}:{body}" }));
  for (const secret of ["", "whsec_", "whsec_c2hvcnQ=", everybody, whsec.slice(6), `${whsec} `]) {
    assert.equal(standardWebhooks.keyFrom(secret), undefined, secret);
  }
  assert.equal(stripe.keyFrom(""), undefined);
});

test("a message that the kit for tests signs has the headers that its sender has published, and is taken in each scheme", () => {
  const signed = (scheme: KnownScheme, secret: string, text: string, headers = {}) => {
    const key = scheme.keyFrom(secret) ?? assert.fail("no key");
    const newId = () => "made-for-it";
    const message = { body: Buffer.from(text), now: seconds * 1_000 + 999, newId, headers: new Headers(headers) };
    return Object.fromEntries(signedHeaders(scheme, key, message));
  };
  assert.deepEqual(signed(github, everybody, "Hello, World!"), ofGithub);
  assert.deepEqual(signed(standardWebhooks, whsec, body, { "Webhook-Id": standard["webhook-id"] }), standard);
  const own = made({ header: "X-Sig", encoding: "base64", time: "X-Time", id: "X-Id", signs: "{id}.{time}.{body}" });
  // One secret of the kit fits all of them.
  assert.equal(check(stripe, whsec, signed(stripe, whsec, body), body), "right");
  for (const scheme of [standardWebhooks, own]) {
    assert.equal(check(scheme, whsec, signed(scheme, whsec, body), body), "made-for-it");
  }
});
