// When whoever comes new waits only for a short time, and whose fault it is. The test moves the clock, a millisecond at a
// time, so it does not matter how fast this computer is.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fairQueue, newSignIns, strangers } from "../../src/connect/fair-queue.ts";

interface Caller {
  readonly queue: string;
  readonly isFurther?: boolean;
}
interface Waiter {
  readonly caller: Caller;
  readonly until: number;
  readonly isShort: boolean;
}

/** `connections` that are each held for 20 milliseconds, and callers who ask again as soon as they hear something. */
function simulation(connections = 10) {
  let now = 0;
  const queue = fairQueue<Waiter>(connections, () => now);
  const waiting = new Set<Waiter>();
  const held = new Set<{ readonly caller: Caller; readonly until: number }>();
  const heard = { answered: 0, refusedLate: 0, refusedSoon: 0 };
  let isStill = false;

  const come = (caller: Caller) => {
    const isShort = queue.isCrowded(caller);
    const waiter = { caller, isShort, until: now + (isShort ? 200 : 2000) };
    queue.add(waiter, caller);
    waiting.add(waiter);
  };
  const giveBack = () => {
    for (const one of [...held].filter(({ until }) => until <= now)) {
      held.delete(one);
      queue.release(one.caller.queue);
      heard.answered += 1;
      come(one.caller);
    }
  };
  const refuse = () => {
    for (const waiter of [...waiting].filter(({ until }) => until <= now)) {
      waiting.delete(waiter);
      queue.remove(waiter, waiter.caller);
      heard[waiter.isShort ? "refusedSoon" : "refusedLate"] += 1;
      come(waiter.caller);
    }
  };
  const handOut = () => {
    while (held.size < connections && queue.hasNext()) {
      const next = queue.next() ?? assert.fail();
      waiting.delete(next);
      held.add({ caller: next.caller, until: now + 20 });
    }
  };
  const step = () => {
    now += 1;
    if (!isStill) {
      giveBack();
    }
    refuse();
    handOut();
  };
  return {
    queue,
    add(count: number, name: string, isFurther = false) {
      for (let one = 0; one < count; one += 1) {
        come({ queue: name, isFurther });
      }
    },
    /** What was heard in this time. */
    pass(ms: number) {
      const before = { ...heard };
      for (let left = ms; left > 0; left -= 1) {
        step();
      }
      return {
        answered: heard.answered - before.answered,
        refusedLate: heard.refusedLate - before.refusedLate,
        refusedSoon: heard.refusedSoon - before.refusedSoon,
      };
    },
    /** So many of those who wait hang up, and do not come back. */
    leave(count: number) {
      for (const waiter of [...waiting].slice(0, count)) {
        waiting.delete(waiter);
        queue.remove(waiter, waiter.caller);
      }
    },
    still(next: boolean) {
      isStill = next;
    },
  };
}

test("nobody is refused who would be served, and with too many most of what the server can do is still done", () => {
  for (const callers of [200, 500]) {
    const { add, pass } = simulation();
    add(callers, "acme");
    const { answered, ...refused } = pass(10_000);
    assert.deepEqual(refused, { refusedLate: 0, refusedSoon: 0 }, String(callers));
    assert.ok(answered > 4900, `${callers}: ${answered} of 5000`);
  }
  const { add, pass } = simulation();
  add(1500, "acme");
  pass(3000);
  const { answered, refusedLate, refusedSoon } = pass(5000);
  assert.ok(refusedSoon > 0 && refusedLate <= refusedSoon / 20, `${refusedSoon} soon, ${refusedLate} late`);
  assert.ok(answered >= 0.9 * 2500, `${answered} of 2500`);
});

test("the short wait begins at a probable wait of 1.8 seconds, and goes on until it is below 0.2", () => {
  const acme = { queue: "acme" };
  const rising = simulation();
  rising.add(700, "acme"); // 700 times 20 milliseconds over 10 connections: 1.4 seconds.
  rising.pass(3000);
  assert.equal(rising.queue.isCrowded(acme), false);
  const falling = simulation();
  falling.add(1500, "acme");
  falling.pass(3000);
  assert.equal(falling.queue.isCrowded(acme), true);
  falling.leave(800);
  falling.pass(1000);
  assert.equal(falling.queue.isCrowded(acme), true, "1.4 seconds as well, but it has begun");
  falling.leave(630);
  falling.pass(100);
  assert.equal(falling.queue.isCrowded(acme), false, "0.12 seconds");
});

test("after the database stood still, nobody is refused early for a second", () => {
  const { add, pass, still, queue } = simulation();
  add(1500, "acme");
  pass(5000);
  assert.equal(queue.isCrowded({ queue: "acme" }), true);
  assert.equal(queue.isCrowded({ queue: "acme", isFurther: true }), false, "work that has begun has its time");
  still(true);
  pass(300);
  assert.equal(queue.isCrowded({ queue: "acme" }), false);
  pass(700);
  still(false);
  pass(900);
  assert.equal(queue.isCrowded({ queue: "acme" }), false);
  pass(2000);
  assert.equal(queue.isCrowded({ queue: "acme" }), true, "it asks too much as before");
});

test("a company hears that it asks too much only beside another one, and if it has more than its share", () => {
  const { queue, add, pass } = simulation();
  add(1000, "acme");
  pass(100);
  assert.equal(queue.takesTooMuch("acme"), false, "it is alone");
  add(100, strangers);
  add(100, newSignIns);
  pass(100);
  assert.deepEqual([strangers, newSignIns, "acme"].map(queue.takesTooMuch), [false, false, false]);
  add(1, "birch");
  pass(100);
  assert.deepEqual(["acme", "birch", strangers].map(queue.takesTooMuch), [true, false, false]);
});
