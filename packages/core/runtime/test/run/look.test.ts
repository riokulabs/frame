// A look at those who listen leaves nothing behind, because a server takes one each second for as long as it runs.
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { test } from "node:test";
import { lookAtAll, togetherNow } from "../../src/run/look.ts";

const looked = (signal: AbortSignal, ...works: readonly (() => Promise<void>)[]) =>
  lookAtAll({ workspaceId: "019b0000-0000-7000-8000-0000000000aa", works, signal }, () => assert.fail());

test("after a look, also one with a fault, nothing of it stays with the signal of the server", async () => {
  const stopping = new AbortController();
  const { signal } = stopping;
  let during = 0;
  const work = async () => {
    during = getEventListeners(signal, "abort").length;
    assert.ok(togetherNow());
  };
  for (let count = 0; count < 5; count += 1) {
    await looked(signal, work, work);
    await assert.rejects(
      looked(signal, work, () => Promise.reject(new Error("broken"))),
      /broken/u,
    );
  }
  assert.deepEqual([during, getEventListeners(signal, "abort").length], [1, 0]);
  assert.equal(togetherNow(), undefined);
  stopping.abort(new Error("stopping"));
  await assert.rejects(looked(signal, work), /stopping/u);
});
