// The one timer that ends all requests without an answer.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Exchange } from "../../src/answer/answer.ts";
import { type BrokenOff, RunningRequests } from "../../src/server/running-requests.ts";

/** Requests whose code never ends. Those that were answered or cut are in `ended`. */
function hanging(t: TestContext) {
  t.mock.timers.enable({ apis: ["setInterval"] });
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
      cut: end,
      send: async () => end(),
      ...more,
    };
    requests.begin(exchange as unknown as Exchange, () => closed.promise);
    return end;
  };
  return { requests, begin, ended, reports, timers };
}

test("(S) one timer ends each request after its 30 seconds, never earlier, and one that fails takes no other with it", (t) => {
  const { begin, ended, reports } = hanging(t);
  const failing = () => {
    throw new Error("of a listener");
  };
  begin("first", { abort: failing });
  begin("second");
  begin("answering", { hasBegun: true });
  t.mock.timers.tick(700);
  begin("later");
  t.mock.timers.tick(29_299);
  assert.deepEqual(ended, []);
  t.mock.timers.tick(1001);
  assert.deepEqual(ended.slice(0, 2), ["first", "second"]);
  t.mock.timers.tick(700);
  assert.deepEqual(ended, ["first", "second", "later"]);
  assert.equal(reports.length, 3);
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
