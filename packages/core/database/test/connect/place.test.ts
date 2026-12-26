// A request waits in its own queue, however many functions stand between it and the pool.
import assert from "node:assert/strict";
import { test } from "node:test";
import { appPoolOver, type PoolWithSpare } from "../../src/connect/app-pool.ts";
import type { Connection } from "../../src/connect/connect.ts";
import type { Place } from "../../src/connect/fair-queue.ts";
import { refusedOfNow, standIn, withPlace } from "../../src/connect/place.ts";

test("two requests at once each wait in their own queue, and further ahead once they had a connection", async () => {
  const seen: (Place | undefined)[] = [];
  const pool: PoolWithSpare = {
    async use(run, _, place) {
      const { onRefused, ...shown } = place ?? {};
      seen.push(place && (shown as Place));
      onRefused?.({ isShort: true, takesTooMuch: false });
      return run({} as Connection);
    },
    ...{ spare: undefined as never, close: async () => {} },
  };
  const { use } = appPoolOver(pool);
  const ask = () => use(async () => new Promise(setImmediate));
  const request = (queue: string) =>
    withPlace(async () => {
      standIn("new sign-ins", { waitedMs: 700 });
      await ask();
      standIn(queue, { asJob: queue === "birch" });
      await ask();
      return seen.at(-1);
    });
  await Promise.all([request("acme"), request("birch")]);
  await ask(); // Of the app itself.
  const first = { queue: "new sign-ins", isFurther: false, isJob: false, waitedMs: 700 };
  assert.deepEqual(seen, [
    ...[first, first],
    ...[
      { queue: "acme", isFurther: true, isJob: false, waitedMs: 0 },
      { queue: "birch", isFurther: true, isJob: true, waitedMs: 0 },
    ],
    undefined,
  ]);
  // Why it was refused stays with the request, until it gets a connection after all.
  const refusing = appPoolOver({
    ...pool,
    use: async (_run, _signal, place) => place?.onRefused?.({ isShort: true, takesTooMuch: true }) as never,
  });
  await withPlace(async () => {
    standIn("acme");
    await refusing.use(async () => {});
    assert.deepEqual(refusedOfNow(), { isShort: true, takesTooMuch: true });
    await ask();
    assert.equal(refusedOfNow(), undefined);
  });
  assert.throws(() => standIn("acme"), TypeError);
});
