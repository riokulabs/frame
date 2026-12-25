// Whose turn it is for a connection, with a clock that the test moves (RFC 64 rules 7 to 14).
import assert from "node:assert/strict";
import { test } from "node:test";
import { fairQueue } from "../../src/connect/fair-queue.ts";
import { isGone, world } from "../support/pool-world.ts";

function made(max: number) {
  let now = 0;
  const queue = fairQueue<string>(max, () => now);
  const add = (name: string, count = 1, isFurther = false) => {
    for (let one = 0; one < count; one += 1) {
      queue.limitFor({ queue: name, isFurther });
      queue.add(`${name}${isFurther ? " further" : ""} ${one}`, { queue: name, isFurther });
    }
  };
  /** Hands out connections until nobody may have one, or `count` of them. Gives the queue of each. */
  const handOut = (count = max) => {
    const turns: string[] = [];
    while (turns.length < count && queue.hasNext()) {
      turns.push(queue.next()?.replace(/ \d+$/, "") ?? assert.fail());
    }
    return turns;
  };
  const pass = (ms: number) => {
    now += ms;
  };
  return { queue, add, handOut, pass };
}

test("the last fifth of the connections is for queues that have none, as long as a second one asked within a minute", () => {
  const cases: [max: number, whileShared: number][] = [
    [1, 1],
    [2, 1],
    [5, 4],
    [10, 8],
    [13, 10],
  ];
  for (const [max, whileShared] of cases) {
    const { queue, add, handOut, pass } = made(max);
    queue.limitFor({ queue: "birch" });
    add("acme", 100);
    assert.equal(queue.wanted(), whileShared, `${max}: opens no more than may be used`);
    assert.equal(handOut().length, whileShared, String(max));
    if (max > whileShared) {
      add("birch");
      assert.deepEqual(handOut(1), ["birch"], `${max}: at once`);
      queue.release("birch", true);
    }
    pass(59_999);
    assert.equal(queue.hasNext(), false, String(max));
    pass(1);
    assert.equal(handOut(max - whileShared).length, max - whileShared, `${max}: alone it gets all`);
  }
});

test("a free connection goes to the queue that has the fewest, and of two to the one whose turn is longer ago", () => {
  const { queue, add, handOut } = made(10);
  add("acme", 1000);
  assert.deepEqual(handOut(2), ["acme", "acme"]);
  add("birch");
  assert.deepEqual(handOut(1), ["birch"], "it stands before a thousand others");
  add("birch", 10);
  add("cedar", 10);
  assert.deepEqual(handOut(4), ["cedar", "birch", "cedar", "acme"]);
  // Each has a third, and it stays like that whoever gives one back.
  const holders = ["acme", "acme", "acme", "birch", "birch", "cedar", "cedar"];
  const count = { acme: 3, birch: 2, cedar: 2 } as Record<string, number>;
  for (let turn = 0; turn < 60; turn += 1) {
    const back = holders.splice((turn * 5) % holders.length, 1)[0] ?? assert.fail();
    queue.release(back, true);
    count[back] = (count[back] ?? 0) - 1;
    add(back);
    for (const name of handOut(1)) {
      holders.push(name);
      count[name] = (count[name] ?? 0) + 1;
    }
    add("birch");
    add("cedar");
  }
  assert.ok(
    Object.values(count).every((has) => has === 2 || has === 3),
    JSON.stringify(count),
  );
});

test("while there is only one connection, as after an outage, it goes from queue to queue", () => {
  const { queue, add, handOut } = made(10);
  add("acme", 100);
  add("birch", 3);
  add("cedar", 3);
  const turns: string[] = [];
  for (let turn = 0; turn < 9; turn += 1) {
    const [name = assert.fail()] = handOut(1);
    turns.push(name);
    queue.release(name, true);
  }
  assert.deepEqual(turns, ["acme", "birch", "cedar", "acme", "birch", "cedar", "acme", "birch", "cedar"]);
});

test("whoever had a connection before comes first in their own queue, and does not pass another one", () => {
  const { add, handOut } = made(10);
  add("acme", 2);
  add("birch");
  add("acme", 1, true);
  assert.deepEqual(handOut(3), ["acme further", "birch", "acme"]);
});

test("after two seconds without a moment in which nobody waited, new ones wait shorter, while connections come back", () => {
  const { queue, add, handOut, pass } = made(1);
  const limit = (isFurther = false) => queue.limitFor({ queue: "acme", isFurther });
  add("acme", 3);
  handOut();
  pass(1900);
  queue.release("acme", true);
  handOut();
  assert.equal(limit(), 2000, "not yet two seconds");
  pass(100);
  assert.deepEqual([limit(), limit(true)], [200, 2000], "work that has begun has its time");
  assert.equal(queue.limitFor({ queue: "birch" }), 2000, "another queue is not meant");
  pass(901);
  assert.equal(limit(), 2000, "none came back for more than a second: it may be the database");
  queue.release("acme", false);
  assert.equal(limit(), 2000, "nor does one count that broke");
  handOut();
  queue.release("acme", true);
  assert.equal(limit(), 2000, "the last one has had its turn, so nobody waits any more");
});

test("while too much is asked, a refusal comes after 0.2 seconds and is no word about the server", async (t) => {
  const { pool, pass, nothing, set } = world(t, 1);
  let isOver = false;
  /** It gives its connection back every 100 milliseconds, and asks again at once. */
  const busy = Array.from({ length: 6 }, async () => {
    while (!isOver) {
      await pool.use(() => new Promise<void>((done) => setTimeout(done, 100))).catch(() => {});
    }
  });
  await pass(2200);
  const refused = assert.rejects(pool.use(nothing), { code: "database.busy" });
  await pass(250);
  await refused;
  // The server hangs from now on. Then everybody has the usual time, and hears that it is gone.
  isOver = true;
  set("hangs");
  const hanging = Promise.withResolvers<void>();
  const last = pool.use(() => hanging.promise).catch(() => {});
  await pass(1200);
  const late = assert.rejects(pool.use(nothing), isGone);
  await pass(2100);
  hanging.resolve();
  await pass(300);
  await Promise.all([late, last, ...busy]);
});

test("a place that is kept free makes the pool open none, and whoever comes from another queue has it at once", async (t) => {
  const { pool, open, pass, nothing } = world(t, 5);
  const until = Promise.withResolvers<void>();
  await pool.use(nothing, undefined, { queue: "birch" });
  const acme = Array.from({ length: 20 }, () => pool.use(() => until.promise, undefined, { queue: "acme" }));
  await pass(500);
  assert.equal(open.size, 4);
  let isDone = false;
  void pool.use(nothing, undefined, { queue: "birch" }).then(() => {
    isDone = true;
  });
  await pass(50);
  assert.deepEqual([isDone, open.size], [true, 5]);
  await pass(200);
  assert.equal(open.size, 5, "the free one goes to nobody of acme");
  until.resolve();
  await pass(100);
  await Promise.all(acme);
});

test("whoever gives up in the moment in which a connection comes takes no place with them, a thousand times", async (t) => {
  const { pool, open, pass, nothing } = world(t, 1);
  let served = 0;
  for (let turn = 0; turn < 1000; turn += 1) {
    const until = Promise.withResolvers<void>();
    const leaving = new AbortController();
    const first = pool.use(() => until.promise);
    const second = pool.use(async () => {}, leaving.signal).catch(() => {});
    const third = pool.use(async () => {
      served += 1;
    });
    // Before, while and after the connection comes back.
    until.resolve();
    for (let step = 0; step < turn % 12; step += 1) {
      await Promise.resolve();
    }
    leaving.abort(new Error("gone"));
    await Promise.all([first, second, third]);
  }
  await pass(50);
  await pool.use(nothing);
  assert.deepEqual([served, open.size], [1000, 1]);
});
