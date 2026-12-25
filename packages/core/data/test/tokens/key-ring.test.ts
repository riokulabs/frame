// What a server does with the keys for the seals, while somebody adds one and ends the others.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { inspect } from "node:util";
import type { TokenKeyRow } from "@unpublished/database";
import { makeSecret, makeTokenStore, readSecret, TokenKeyRing } from "../../src/tokens/tokens.ts";

const acme = "0197f0c2-0000-7000-8000-000000000001";
const [first, second] = [Buffer.alloc(32, 1), Buffer.alloc(32, 2)];
const rowOf = (key: Buffer | string, canSeal = true): TokenKeyRow => ({
  ...{ id: `key ${key[0]}`, key: typeof key === "string" ? key : key.toString("base64url"), canSeal },
});
const session = (...rows: TokenKeyRow[]) => ({ tokenKeys: async () => rows });
const busy = { code: "system.busy" };

/** `state.rows` is what the database says, or that it is away. `pass` moves the time on. */
async function server(t: TestContext, ...rows: TokenKeyRow[]) {
  const state: { rows: TokenKeyRow[] | "away" } = { rows };
  let passed = 0;
  t.mock.restoreAll();
  t.mock.method(performance, "now", () => passed);
  t.mock.method(Date, "now", () => passed);
  const damaged: string[] = [];
  const ring = new TokenKeyRing(
    async () => (state.rows === "away" ? assert.fail("The database is away.") : state.rows),
    (id) => damaged.push(id),
  );
  await ring.start();
  const pass = (ms: number) => {
    passed += ms;
  };
  return { ring, state, damaged, pass, whoAsks: makeTokenStore(undefined as never, ring).whoAsks };
}

test("(S) a token with a key that a server may not know yet is not refused for good, and the server reads the keys first", async (t) => {
  const { ring, state, pass, whoAsks } = await server(t, rowOf(first));
  const [known, unknown] = [makeSecret(acme, first).text, makeSecret(acme, second).text];
  const required = { code: "auth.required" };
  pass(59_999);
  assert.deepEqual(await whoAsks(unknown), required, "every key was read less than a minute ago");
  state.rows = "away";
  pass(1);
  assert.deepEqual([await whoAsks(unknown), await whoAsks("no token at all")], [busy, required]);
  assert.ok(readSecret(known, ring.counting), "one with a seal that it knows goes on");
  // The old key was ended meanwhile, and there is a new one.
  state.rows = [rowOf(second, false)];
  pass(1000);
  assert.deepEqual(await whoAsks(known), required);
  assert.ok(readSecret(unknown, ring.counting));
  assert.equal(ring.isOld, false);
});

test("(S) a new token gets the newest key that can seal, and none while there is no such key; a sign-in always gets one", async (t) => {
  const { ring, state } = await server(t, rowOf(second, false), rowOf(first));
  assert.deepEqual(ring.forSignIn, first);
  // The transaction counts, and not what the server read before it.
  assert.deepEqual(await ring.forNewToken(session(rowOf(second), rowOf(first))), second);
  await assert.rejects(ring.forNewToken(session(rowOf(second, false))), busy);
  state.rows = [rowOf(second, false)];
  await ring.renew();
  assert.deepEqual(ring.forSignIn, second);
});

test("(S) a damaged key takes nothing away from the others, is told once, and no error shows any part of it", async (t) => {
  const whole = first.toString("base64url");
  const wrong = ["", whole.slice(1), `${whole}A`, `${whole}=`, `${whole.slice(0, -1)}F`, `${whole.slice(0, -1)}+`];
  for (const text of wrong) {
    const { ring, damaged } = await server(t, { ...rowOf(text), id: "damaged" }, rowOf(second));
    await ring.renew();
    assert.deepEqual([ring.counting, damaged], [[second], ["damaged"]], text);
    await assert.rejects(server(t, rowOf(text)), (error) => {
      assert.match(String(error), /is damaged/u);
      assert.ok(!inspect(error).includes("AQEBAQEB"), text);
      return true;
    });
  }
  await assert.rejects(server(t), /has no key for tokens yet.*migrate expand/u);
});

test("(S) an ended key does not go on because the one in its place is damaged, or because there is none", async (t) => {
  for (const rows of [[], [rowOf("damaged")]]) {
    const { ring, state, whoAsks } = await server(t, rowOf(first));
    state.rows = rows;
    await ring.renew();
    assert.deepEqual(await whoAsks(makeSecret(acme, first).text), { code: "auth.required" });
    assert.deepEqual(ring.forSignIn, first, "a sign-in still gets a seal");
    await assert.rejects(ring.forNewToken(session(...rows)), busy);
  }
});

test("(S) while the database gives no answer, one waits for the keys for 2 seconds, and nobody after that", async (t) => {
  const { ring, pass } = await server(t, rowOf(first));
  const silent = new TokenKeyRing(
    (isFirst) => (isFirst ? Promise.resolve([rowOf(first)]) : new Promise(() => {})),
    assert.fail,
  );
  await silent.start();
  pass(60_000);
  assert.ok(ring.isOld);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let waiting = 2;
  const wait = async () => {
    await silent.ready();
    waiting -= 1;
  };
  const both = [wait(), wait()];
  t.mock.timers.tick(1999);
  await new Promise(setImmediate);
  assert.equal(waiting, 2);
  t.mock.timers.tick(1);
  await Promise.all(both);
  await silent.ready(); // Without another tick this would never end.
  assert.ok(silent.isOld);
});
