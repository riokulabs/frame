// A clock that a test moves, so that no test waits for a time limit. The kernel sets timers and also measures the time
// with `performance.now()`. The timers of `node:test` do not move that one, so both are replaced here. `node:test` puts
// them back after the test, also when it fails.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";

export interface TestClock {
  /** The next call sets a timer, sooner or later. Await this after the call: only then can the clock move past it. */
  timerIsSet: Promise<void>;
  /** Like code that never pauses: the time goes on, and no timer runs. */
  compute(milliseconds: number): void;
  /** Like code that waits: the time goes on, and each timer runs that is due. */
  wait(milliseconds: number): void;
  /** Fails unless `work` ends after exactly this time. */
  endsAfter(work: Promise<unknown>, milliseconds: number): Promise<void>;
}

/** In milliseconds. Every time in these tests is a multiple of it. */
const step = 1000;
/** Past every time limit. */
const farAway = 10_000_000;

/** Enough for what is left to do after a timer: none of that waits for a file. */
async function someTurns(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

export function testClock(t: TestContext): TestClock {
  const { timers } = t.mock;
  let now = performance.now();
  t.mock.method(performance, "now", () => now);
  timers.enable({ apis: ["setTimeout"] });
  const first = Promise.withResolvers<void>();
  const { setTimeout: mocked } = globalThis;
  const setAndTell = (...given: Parameters<typeof mocked>) => {
    first.resolve();
    return mocked(...given);
  };
  globalThis.setTimeout = Object.assign(setAndTell, { __promisify__: mocked.__promisify__ });
  /** In steps, because what ends after one timer can set the next one. */
  const pass = async (milliseconds: number) => {
    for (let left = milliseconds; left > 0; left -= step) {
      const passed = Math.min(step, left);
      now += passed;
      timers.tick(passed);
      await someTurns();
    }
  };
  return {
    timerIsSet: first.promise,
    compute(milliseconds) {
      now += milliseconds;
    },
    wait(milliseconds) {
      now += milliseconds;
      timers.tick(milliseconds);
    },
    async endsAfter(work, milliseconds) {
      let hasEnded = false;
      const end = work.then(() => {
        hasEnded = true;
      });
      await someTurns(); // Until it waits.
      try {
        await pass(milliseconds - 1);
        assert.equal(hasEnded, false, `It ended before ${milliseconds} milliseconds.`);
        await pass(1);
        assert.equal(hasEnded, true, `It went on after ${milliseconds} milliseconds.`);
      } finally {
        timers.tick(farAway); // Otherwise what still waits after a mistake would keep the process alive.
      }
      await end;
    },
  };
}
