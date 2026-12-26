// In which queue a request stands, by what its server remembers. The test moves the clock.
import assert from "node:assert/strict";
import { test } from "node:test";
import { newSignIns, strangers } from "@unpublished/database";
import { type Caller, type Heard, knownCallers, WaitedTooLong } from "../src/known-callers.ts";

const [acme, birch] = ["acme", "birch"];
const callerOf = (seal: Caller["seal"], secret = `a ${seal}`) => ({
  in: (workspaceId: string): Caller => ({ secret, workspaceId, seal }),
});
const [token, signIn, invented] = [callerOf("token"), callerOf("sign-in"), callerOf("none")];

function made(most?: number) {
  let now = 0;
  const known = knownCallers(most, () => now);
  /** One request: the queue in which it stood, and what the database said then. */
  const ask = async (caller: Caller, heard?: Heard) => {
    const turn = await known.enter(caller);
    turn.done(heard);
    return turn.queue;
  };
  const pass = (ms: number) => {
    now += ms;
  };
  return { known, ask, pass };
}

test("what the server heard last comes before the seal, for 10 minutes and for each workspace by itself", async () => {
  const { ask, pass } = made();
  assert.deepEqual(
    [await ask(token.in(acme)), await ask(signIn.in(acme)), await ask(invented.in(acme))],
    [acme, newSignIns, strangers],
  );
  await ask(signIn.in(acme), "counts");
  await ask(signIn.in(birch), "not here");
  await ask(invented.in(acme), "counts"); // A sign-in from before there were seals.
  assert.deepEqual(
    [await ask(signIn.in(acme)), await ask(signIn.in(birch)), await ask(invented.in(acme))],
    [acme, strangers, acme],
  );
  await ask(token.in(acme), "ended");
  assert.equal(await ask(token.in(acme)), strangers);
  await ask(signIn.in(acme), "ended");
  assert.equal(
    await ask(signIn.in("cedar")),
    strangers,
    "it has ended everywhere, so it takes no turn of the new ones",
  );
  pass(10 * 60_000);
  assert.deepEqual([await ask(token.in(acme)), await ask(signIn.in(acme))], [acme, newSignIns]);
});

test("of 50 requests with a secret that nobody knows here, one asks at a time, also when the first one leaves", async () => {
  const { known } = made();
  const caller = signIn.in(acme);
  const leaving = new AbortController();
  const first = await known.enter(caller);
  const queues: string[] = [];
  const left = assert.rejects(known.enter(caller, leaving.signal), { name: "AbortError" });
  const others = Array.from({ length: 49 }, async () => {
    const turn = await known.enter(caller);
    queues.push(turn.queue);
    await new Promise(setImmediate);
    turn.done("counts");
  });
  leaving.abort();
  await left;
  await new Promise(setImmediate);
  assert.deepEqual(queues, []);
  first.done(undefined); // Its caller left, or it was refused: it heard nothing.
  await new Promise((resolve) => setImmediate(resolve));
  await Promise.all(others);
  assert.deepEqual([queues[0], new Set(queues.slice(1))], [newSignIns, new Set([acme])]);
  // In another workspace it asks by itself, but still one at a time.
  const [one, other] = [known.enter(signIn.in(birch)), known.enter(signIn.in("cedar"))];
  let isIn = false;
  void other.then(() => {
    isIn = true;
  });
  const turn = await one;
  await new Promise(setImmediate);
  assert.equal(isIn, false);
  turn.done("ended");
  assert.equal((await other).queue, strangers);
});

test("(S) whoever waits for another request is refused after 2 seconds, and takes no turn away with them", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { known } = made();
  const first = await known.enter(token.in(acme));
  const refused = Array.from({ length: 17 }, () => assert.rejects(known.enter(token.in(acme)), WaitedTooLong));
  t.mock.timers.tick(1999);
  const late = known.enter(token.in(acme));
  t.mock.timers.tick(1);
  await Promise.all(refused);
  first.done(undefined);
  assert.equal((await late).queue, acme);
});

test("(S) thousands of requests with one invented cookie are asked one by one, and cost no time while they wait", {
  timeout: 5000,
}, async () => {
  const { known } = made();
  let asked = 0;
  let atOnce = 0;
  const began = performance.now();
  await Promise.all(
    Array.from({ length: 5000 }, async (_, index) => {
      const turn = await known.enter(invented.in(index % 2 === 0 ? acme : birch));
      asked += 1;
      atOnce += 1;
      assert.deepEqual([turn.queue, atOnce], [strangers, 1]);
      await Promise.resolve();
      atOnce -= 1;
      turn.done("ended");
    }),
  );
  assert.equal(asked, 5000);
  assert.ok(performance.now() - began < 1500, `${performance.now() - began} ms`);
});

test("invented secrets push out nobody, and what is kept has an end", async () => {
  const { ask } = made(100);
  await ask(token.in(acme), "ended");
  await ask(signIn.in(acme), "counts");
  for (let count = 0; count < 1000; count += 1) {
    await ask(callerOf("none", `invented ${count}`).in(acme), count % 2 === 0 ? "ended" : "not here");
  }
  assert.deepEqual([await ask(token.in(acme)), await ask(signIn.in(acme))], [strangers, acme]);
  for (let count = 0; count < 99; count += 1) {
    await ask(callerOf("token", `token ${count}`).in(birch), "ended");
    await ask(signIn.in(acme)); // At work, so it stays.
  }
  assert.deepEqual(
    [await ask(signIn.in(acme)), await ask(token.in(acme))],
    [acme, acme],
    "the quiet one was forgotten",
  );
  for (let count = 0; count < 20; count += 1) {
    await ask(signIn.in(`workspace ${count}`), "counts");
  }
  assert.equal(await ask(signIn.in(acme)), newSignIns, "20 workspaces of one sign-in");
});

test("(S) of one sign-in 20 workspaces are remembered, also those that are not there, and the one not used for longest goes", async () => {
  const { ask } = made();
  await ask(signIn.in(acme), "counts");
  await ask(signIn.in(birch), "counts");
  for (let number = 0; number < 18; number += 1) {
    await ask(signIn.in(`nobody ${number}`), "not here");
  }
  assert.equal(await ask(signIn.in(acme)), acme); // Used again, so Birch is the oldest now.
  await ask(signIn.in("one more"), "not here");
  assert.deepEqual([await ask(signIn.in(acme)), await ask(signIn.in(birch))], [acme, newSignIns]);
});
