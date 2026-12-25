// To which try and which request a rejected promise belongs. not-awaited.db-test.ts has the same with a whole app.
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { inRequest, inTry, type NotAwaited, takeRejected } from "../../src/run/request-context.ts";

const reject = (error: string) => assert.ok(takeRejected(error, Promise.resolve()));
/** Runs the code in a request, and gives what the log would get. */
async function toldOf(run: () => Promise<void>) {
  const told: NotAwaited[] = [];
  const running = { number: "7", signal: new AbortController().signal };
  await inRequest(running, (entry) => told.push(entry), run);
  await nextTurn();
  return told;
}

test("only what was rejected in a try of an action counts for this try", async () => {
  const clean: boolean[] = [];
  const told = await toldOf(async () => {
    reject("before");
    await inTry("ticket.close", async (isClean) => {
      reject("first");
      clean.push(await isClean());
    });
    await inTry("ticket.close", async (isClean) => {
      clean.push(await isClean());
    });
  });
  assert.deepEqual(clean, [false, true]);
  assert.deepEqual(told, [
    { request: "7", error: "before" },
    { request: "7", action: "ticket.close", error: "first" },
  ]);
  assert.equal(takeRejected("outside of every request", Promise.resolve()), false);
});

test("the log gets 10 entries of a request at most, and later one in each minute", async (t) => {
  let now = 0;
  mock.method(performance, "now", () => now);
  t.after(() => mock.restoreAll());
  const waiting = Promise.withResolvers<void>();
  const counts: number[] = [];
  let late = Promise.resolve();
  const told = await toldOf(async () => {
    for (let count = 0; count < 12; count += 1) {
      reject("early");
    }
    late = waiting.promise.then(async () => {
      for (const at of [59_999, 60_000, 60_001]) {
        now = at;
        reject("late");
        await nextTurn();
        counts.push(told.length);
      }
    });
  });
  assert.equal(told.length, 10);
  waiting.resolve();
  await late;
  assert.deepEqual(counts, [10, 11, 11]);
});
