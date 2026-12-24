import assert from "node:assert/strict";
import { createHook } from "node:async_hooks";
import crypto from "node:crypto";
import { type TestContext, test } from "node:test";
import { ctx, memoryStore, user } from "./support/memory-store.ts";
import { provider } from "./support/provider.ts";

const address = "ana@example.com";
const password = "correct horse battery";

/** As the RFC describes it, with nothing of the library. */
function hashOf(text: string, salt = "00112233445566778899aabbccddeeff") {
  const key = crypto.scryptSync(text, salt, 64, { N: 16_384, r: 16, p: 1, maxmem: 64 * 1024 * 1024 });
  return `${salt}:${key.toString("hex")}`;
}
const signedUp = (passwordHash = hashOf(password)) => memoryStore({ [address]: { id: user, passwordHash } });

test("RFC 45 rules 34 and 35: signing up and in make only these calls, in this order", async () => {
  const { store, calls, secrets } = memoryStore();
  const first = await provider.signUp(ctx, { store, address, password });
  assert.deepEqual(calls.splice(0), [
    ["userByAddress", address],
    ["makeUser", address],
    ["setPassword", user],
    ["makeSignIn", user],
  ]);
  const second = await provider.signIn(ctx, { store, address, password });
  assert.deepEqual(calls, [
    ["userByAddress", address],
    ["makeSignIn", user],
  ]);
  assert.deepEqual([first, second], secrets);
  assert.notEqual(first, second);
  assert.ok(secrets.every((secret) => /^[A-Za-z0-9]{32,}$/.test(secret)));
});

test("RFC 45: node:crypto alone can test the hash, with N 16384, r 16 and p 1", async () => {
  const { store, known } = memoryStore();
  await provider.signUp(ctx, { store, address, password });
  const hash = known[address]?.passwordHash ?? "";
  assert.match(hash, /^[0-9a-f]{32}:[0-9a-f]{128}$/);
  assert.equal(hash, hashOf(password, hash.slice(0, 32)));
});

test("RFC 51 rule 19: a new hash is of the same form, with a salt of its own, and signIn takes it", async () => {
  const [hash, other] = [await provider.hash(ctx, { password }), await provider.hash(ctx, { password })];
  assert.equal(hash, hashOf(password, hash.slice(0, 32)));
  assert.notEqual(hash, other);
  const { store } = signedUp(hash);
  assert.equal(typeof (await provider.signIn(ctx, { store, address, password })), "string");
  assert.equal(await provider.signIn(ctx, { store, address, password: `${password}!` }), undefined);
});

test("an address that has a user gets no second one", async () => {
  const { store, calls } = signedUp();
  assert.equal(await provider.signUp(ctx, { store, address, password }), undefined);
  assert.deepEqual(calls, [["userByAddress", address]]);
});

test("RFC 45 rule 19: one hash is computed for each answer, also for an unknown address", async (t: TestContext) => {
  // Node.js itself says when it begins one. The function of node:crypto for tests, scryptSync, is none of these.
  let hashes = 0;
  const watch = createHook({ init: (_id, type) => (hashes += type === "SCRYPTREQUEST" ? 1 : 0) }).enable();
  t.after(() => watch.disable());
  const stores = {
    "right password": [signedUp(), password],
    "wrong password": [signedUp(), "correct horse batterz"],
    "unknown address": [memoryStore(), password],
    "no password": [memoryStore({ [address]: { id: user } }), password],
  } as const;
  const seen: Record<string, unknown> = {};
  for (const [name, [{ store }, given]] of Object.entries(stores)) {
    hashes = 0;
    const answer = await provider.signIn(ctx, { store, address, password: given });
    seen[name] = [typeof answer, hashes];
  }
  assert.deepEqual(seen, {
    "right password": ["string", 1],
    "wrong password": ["undefined", 1],
    "unknown address": ["undefined", 1],
    "no password": ["undefined", 1],
  });
});

test("only the whole password counts, up to its last character", async () => {
  const long = "a".repeat(511);
  const wrong = [
    [`${long}b`, `${long}c`],
    [password, ""],
    [password, "Correct horse battery"],
    [password, `${password} `],
  ] as const;
  for (const [right, given] of wrong) {
    const { store, calls } = signedUp(hashOf(right));
    assert.equal(await provider.signIn(ctx, { store, address, password: given }), undefined, given);
    assert.deepEqual(calls, [["userByAddress", address]]);
  }
  const { store } = signedUp(hashOf(`${long}b`));
  assert.equal(typeof (await provider.signIn(ctx, { store, address, password: `${long}b` })), "string");
});

test("a hash that is empty, cut short or of another form is never a yes", async () => {
  const hash = hashOf(password);
  const broken = [
    "",
    ":",
    hash.slice(0, 32),
    hash.slice(0, 33),
    hash.slice(0, -1),
    hash.slice(33),
    "$2b$10$abc",
    "a:b",
  ];
  for (const passwordHash of broken) {
    const { store, calls, secrets } = signedUp(passwordHash);
    const answer = await provider.signIn(ctx, { store, address, password }).catch(() => "an error");
    assert.ok(answer === undefined || answer === "an error", passwordHash);
    assert.deepEqual([calls, secrets], [[["userByAddress", address]], []]);
  }
});

test("RFC 45 rule 33: an error of the store comes out as itself, also when the library hides it", async () => {
  const run = {
    userByAddress: provider.signIn,
    makeUser: provider.signUp,
    setPassword: provider.signUp,
    makeSignIn: provider.signUp,
  };
  for (const [name, call] of Object.entries(run)) {
    const failure = new Error(`${name} failed`);
    const store = { ...memoryStore().store, [name]: () => Promise.reject(failure) };
    await assert.rejects(call(ctx, { store, address, password }), (error) => error === failure, name);
  }
});

test("two calls at the same moment each use their own store", async () => {
  const ana = signedUp();
  const ben = signedUp(hashOf("another long password"));
  const answers = await Promise.all([ana, ben].map(({ store }) => provider.signIn(ctx, { store, address, password })));
  assert.deepEqual(answers, [ana.secrets[0], undefined]);
  assert.equal(typeof ana.secrets[0], "string");
  assert.deepEqual([ana.secrets.length, ben.secrets.length], [1, 0]);
});
