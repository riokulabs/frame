// When the place of a request is free again, however the request ends.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { getHeapStatistics } from "node:v8";
import { newSignIns, roomForTexts, standIn, strangers, withPlace } from "@unpublished/database";
import { countRequests } from "../../src/run/in-progress.ts";
import { inRequest } from "../../src/run/request-context.ts";
import {
  beginInLine,
  beginStream,
  closeWith,
  duringRequest,
  holdForGood,
  movePlaceTo,
} from "../../src/run/request-place.ts";
import { requestOf } from "../support/request-of.ts";

/** A server with 10 places, and how many of them are free. */
function server() {
  const counts = countRequests(10);
  /** One request, whose answer is over when `closed` is fulfilled. */
  const ask = (closed: Promise<void>, code: () => Promise<unknown>, tooLong = () => {}) =>
    inRequest(
      requestOf(),
      () => {},
      async () => {
        closeWith(closed);
        assert.equal(beginInLine(counts, strangers), true);
        assert.equal(beginInLine(counts, strangers), true, "asked twice, it has one place");
        await duringRequest(code, tooLong);
      },
    );
  const free = () => {
    const places = [];
    for (;;) {
      const place = counts.begin("acme");
      if (typeof place === "string") {
        for (const one of places) {
          one.end();
        }
        return places.length;
      }
      places.push(place);
    }
  };
  return { ask, free };
}
const later = () => Promise.withResolvers<void>();
const turn = () => new Promise(setImmediate);

test("(S) a place is free when the answer is over and the code has ended, whichever comes last", async () => {
  const { ask, free } = server();
  assert.equal(free(), 11);
  const [closed, code] = [later(), later()];
  const request = ask(closed.promise, () => code.promise);
  closed.resolve(); // Whoever asked hung up, and the code runs on.
  await turn();
  assert.equal(free(), 10);
  code.resolve();
  await request;
  await turn();
  assert.equal(free(), 11);
  const slow = later();
  await ask(slow.promise, async () => {}); // It reads the answer slowly.
  assert.equal(free(), 10);
  slow.resolve();
  await turn();
  assert.equal(free(), 11);
});

test("(S) after 2,000 requests that ended in every way, all places are free", async () => {
  const { ask, free } = server();
  const over = Promise.resolve();
  const broken = async () => assert.fail("of the app");
  for (let round = 0; round < 400; round += 1) {
    await ask(over, async () => {});
    await assert.rejects(ask(over, broken));
    await ask(over, async () => {
      movePlaceTo(newSignIns);
      movePlaceTo("acme");
      assert.equal(beginStream(), true);
    });
    // The framework never answers this code again. Its request goes on without it, as `http` does when somebody leaves.
    void ask(over, () => {
      holdForGood();
      return new Promise(() => {});
    });
    await Promise.all([ask(over, turn), ask(over, turn)]);
  }
  await turn();
  assert.equal(free(), 11);
});

test("(S) of 2,000 who leave before their code asks for records, nobody keeps a place", async () => {
  const { ask, free } = server();
  for (let round = 0; round < 2000; round += 1) {
    // Something else of this code can still run beside the question that is held.
    void ask(Promise.resolve(), () => {
      holdForGood();
      return new Promise(() => {});
    });
    await Promise.resolve();
  }
  await turn();
  assert.equal(free(), 11);
});

test("(S) code that runs on keeps its place for 30 seconds after the answer, and gives it back only once", async (t: TestContext) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { ask, free } = server();
  let told = 0;
  const code = later();
  const request = ask(
    Promise.resolve(),
    () => code.promise,
    () => {
      told += 1;
    },
  );
  await turn();
  t.mock.timers.tick(29_999);
  assert.deepEqual([free(), told], [10, 0]);
  t.mock.timers.tick(1);
  assert.deepEqual([free(), told], [11, 1]);
  const other = later();
  void ask(other.promise, async () => {});
  assert.equal(free(), 10);
  code.resolve(); // It ends after all. The place is somebody else's now.
  await request;
  await turn();
  assert.equal(free(), 10);
});

test("(S) whoever leaves before the place is taken leaves none behind", async () => {
  const counts = countRequests(10);
  for (let round = 0; round < 100; round += 1) {
    const closed = later();
    await inRequest(
      requestOf(),
      () => {},
      async () => {
        closeWith(closed.promise);
        closed.resolve(); // They hang up while the server still looks for the workspace.
        await turn();
        assert.equal(beginInLine(counts, strangers), true, `round ${round}`);
      },
    );
  }
});

test("(S) the memory for long texts is free at once when the code waits for good, and is given back only once", async () => {
  // Two such questions at once are more than one company may hold.
  const bytes = Math.ceil((getHeapStatistics().heap_size_limit / 2 / 6) * 0.3);
  /** A request that reads, and holds its memory until `over`. Whether there was room. */
  const reads = (over: Promise<void>) =>
    withPlace(() => {
      standIn("acme");
      return roomForTexts(bytes);
    }, over);
  const left = Promise.withResolvers<void>();
  const over = Promise.withResolvers<void>();
  void inRequest(
    requestOf(),
    () => {},
    () =>
      withPlace(async () => {
        standIn("acme");
        assert.equal(roomForTexts(bytes), true);
        await left.promise;
        holdForGood();
        holdForGood(); // Each question of its code that nobody answers any more does this.
        await new Promise(() => {});
      }, over.promise),
  );
  assert.equal(reads(Promise.resolve()), false, "it holds the memory while it runs");
  left.resolve();
  await new Promise(setImmediate);
  const next = Promise.withResolvers<void>();
  assert.equal(reads(next.promise), true, "there is room for the next one");
  over.resolve(); // The time of the first one is over as well.
  await new Promise(setImmediate);
  assert.equal(reads(Promise.resolve()), false, "the next one still holds the memory");
  next.resolve();
});
