// To which try and which request a rejected promise belongs. not-awaited.db-test.ts has the same with a whole app.
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { inOwnContext, inRequest, type NotAwaited, takeRejected } from "../../src/run/request-context.ts";
import { requestOf } from "../support/request-of.ts";

const reject = (error: string) => assert.ok(takeRejected(error, Promise.resolve()));
/** Runs the code in a request, and gives what the log would get. */
async function toldOf(run: () => Promise<void>, caller = new AbortController()) {
  const told: NotAwaited[] = [];
  await inRequest(requestOf("7", caller), (entry) => told.push(entry), run);
  await nextTurn();
  return told;
}

test("only what was rejected in a try or in a hook counts for it", async () => {
  const clean: boolean[] = [];
  const told = await toldOf(async () => {
    reject("before");
    await inOwnContext({ action: "ticket.close" }, async (isClean) => {
      reject("first");
      inOwnContext({ action: "ticket.close", hook: "app.guard" }, () => reject("in its hook"));
      await nextTurn();
      clean.push(isClean());
    });
    await inOwnContext({ action: "ticket.close" }, async (isClean) => {
      await nextTurn();
      clean.push(isClean());
    });
  });
  assert.deepEqual(clean, [false, true]);
  assert.deepEqual(told, [
    { request: "7", error: "before" },
    { request: "7", action: "ticket.close", error: "first" },
    { request: "7", action: "ticket.close", hook: "app.guard", error: "in its hook" },
  ]);
  assert.equal(takeRejected("outside of every request", Promise.resolve()), false);
});

test("(S) a caller who leaves cannot get an action saved whose check was forgotten", async () => {
  for (const leaves of ["before the check refuses", "after it"]) {
    const caller = new AbortController();
    const clean: boolean[] = [];
    const told = await toldOf(async () => {
      await inOwnContext({ action: "ticket.close" }, async (isClean) => {
        if (leaves === "after it") {
          reject("denied");
        }
        caller.abort();
        await nextTurn();
        if (leaves !== "after it") {
          reject("denied");
        }
        await nextTurn();
        await nextTurn();
        clean.push(isClean());
      });
    }, caller);
    assert.deepEqual([clean, told.length], [[false], 1], leaves);
  }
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
