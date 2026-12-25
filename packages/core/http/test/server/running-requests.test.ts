// The one timer that ends all requests without an answer.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Exchange } from "../../src/answer/answer.ts";
import { type BrokenOff, RunningRequests } from "../../src/server/running-requests.ts";

/** Requests whose code never ends. Those that were answered or cut are in `ended`. */
function hanging(t: TestContext) {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let now = 5000;
  t.mock.method(performance, "now", () => now);
  /** All of it goes by at once, and then the timer hears of the last `heard` of it. */
  const pass = (ms: number, heard = ms) => {
    now += ms;
    t.mock.timers.tick(heard);
  };
  const timers = {
    begun: t.mock.method(globalThis, "setInterval").mock,
    ended: t.mock.method(globalThis, "clearInterval").mock,
  };
  const ended: string[] = [];
  const reports: BrokenOff[] = [];
  const requests = new RunningRequests({ answer: 30_000 }, (entry) => reports.push(entry));
  const begin = (name: string, more: Partial<Exchange> = {}) => {
    const closed = Promise.withResolvers<void>();
    const end = () => {
      ended.push(name);
      closed.resolve();
    };
    const exchange = {
      hasBegun: false,
      isCut: false,
      closed: closed.promise,
      abort() {},
      closeAfterAnswer() {},
      cut: end,
      send: async () => end(),
      ...more,
    };
    requests.begin(exchange as unknown as Exchange, () => closed.promise);
    return end;
  };
  return { requests, begin, pass, ended, reports, timers };
}

test("(S) one timer ends each request after its 30 seconds, never earlier, and one that fails takes no other with it", (t) => {
  const { begin, pass, ended, reports } = hanging(t);
  const failing = () => {
    throw new Error("of a listener");
  };
  begin("first", { abort: failing });
  begin("second");
  begin("answering", { hasBegun: true });
  pass(700);
  begin("later");
  pass(29_299);
  assert.deepEqual(ended, []);
  pass(1001);
  assert.deepEqual(ended.slice(0, 2), ["first", "second"]);
  pass(700);
  assert.deepEqual(ended, ["first", "second", "later"]);
  // The process stood still, so there is one look in place of 33.
  begin("stuck");
  pass(31_000, 1000);
  assert.deepEqual(ended.slice(3), ["stuck"]);
  assert.equal(reports.length, 4);
});

test("(S) no timer is left after the last request, and after a stop", async (t) => {
  const { requests, begin, timers } = hanging(t);
  const isLeft = () =>
    timers.begun.callCount() - timers.ended.calls.filter(({ arguments: [timer] }) => timer !== undefined).length;
  const [one, other] = [begin("one"), begin("other")];
  assert.deepEqual([timers.begun.callCount(), isLeft()], [1, 1]);
  one();
  other();
  await requests.none();
  assert.equal(isLeft(), 0);
  begin("hangs");
  assert.equal(isLeft(), 1);
  requests.stopping();
  requests.breakOffAll();
  await requests.none();
  assert.equal(isLeft(), 0);
});
