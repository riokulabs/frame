// A request waits in its own queue, however many functions stand between it and the pool.
import assert from "node:assert/strict";
import { test } from "node:test";
import { appPoolOver, type PoolWithSpare } from "../../src/connect/app-pool.ts";
import type { Connection } from "../../src/connect/connect.ts";
import type { Place } from "../../src/connect/fair-queue.ts";
import { standIn, withPlace } from "../../src/connect/place.ts";

test("two requests at once each wait in their own queue, and further ahead once they had a connection", async () => {
  const seen: (Place | undefined)[] = [];
  const pool: PoolWithSpare = {
    async use(run, _, place) {
      seen.push(place);
      return run({} as Connection);
    },
    ...{ spare: undefined as never, close: async () => {} },
  };
  const { use } = appPoolOver(pool);
  const ask = () => use(async () => new Promise(setImmediate));
  const request = (queue: string) =>
    withPlace(async () => {
      standIn("new sign-ins", 700);
      await ask();
      standIn(queue);
      await ask();
      return seen.at(-1);
    });
  await Promise.all([request("acme"), request("birch")]);
  await ask(); // Of the app itself.
  const first = { queue: "new sign-ins", isFurther: false, waitedMs: 700 };
  assert.deepEqual(seen, [
    ...[first, first],
    ...[
      { queue: "acme", isFurther: true, waitedMs: 0 },
      { queue: "birch", isFurther: true, waitedMs: 0 },
    ],
    undefined,
  ]);
  assert.throws(() => standIn("acme"), TypeError);
});
