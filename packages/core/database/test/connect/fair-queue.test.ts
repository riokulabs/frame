// Whose turn it is for a connection, with a clock that the test moves (RFC 64 rules 7 to 9).
import assert from "node:assert/strict";
import { test } from "node:test";
import { fairQueue, newSignIns, ownWork, strangers } from "../../src/connect/fair-queue.ts";
import { world } from "../support/pool-world.ts";

function made(max: number) {
  let now = 0;
  const queue = fairQueue<string>(max, () => now);
  const add = (name: string, count = 1, isFurther = false) => {
    for (let one = 0; one < count; one += 1) {
      queue.add(`${name}${isFurther ? " further" : ""} ${one}`, { queue: name, isFurther });
    }
  };
  const addJobs = (name: string, count: number, isFurther = false) => {
    for (let one = 0; one < count; one += 1) {
      queue.add(`job of ${name}${isFurther ? " further" : ""} ${one}`, { queue: name, isJob: true, isFurther });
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
  return { queue, add, addJobs, handOut, pass };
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
    add("birch");
    handOut(1);
    queue.release({ queue: "birch" });
    add("acme", 100);
    assert.equal(queue.wanted(), whileShared, `${max}: opens no more than may be used`);
    assert.equal(handOut().length, whileShared, String(max));
    if (max > whileShared) {
      add("birch");
      assert.deepEqual(handOut(1), ["birch"], `${max}: at once`);
      queue.release({ queue: "birch" });
    }
    pass(59_999);
    assert.equal(queue.hasNext(), false, String(max));
    pass(1);
    assert.equal(handOut(max - whileShared).length, max - whileShared, `${max}: alone it gets all`);
  }
});

test("a company that is alone gets all, but while a stranger or a new sign-in waits or has a connection", () => {
  const { queue, add, handOut } = made(5);
  for (const visitor of [strangers, newSignIns]) {
    add(visitor);
    assert.deepEqual(handOut(1), [visitor]);
    add("acme", 100);
    assert.deepEqual(handOut(), ["acme", "acme", "acme"], `${visitor}: the last place is free`);
    queue.release({ queue: visitor });
    assert.deepEqual(handOut(2), ["acme", "acme"], `${visitor}: they are gone, so it gets all five`);
    add(visitor);
    queue.release({ queue: "acme" });
    assert.deepEqual(handOut(), [visitor], "it waits for one that is given back, and not behind the others");
    queue.release({ queue: visitor });
    queue.clear();
    for (let one = 0; one < 4; one += 1) {
      queue.release({ queue: "acme" });
    }
  }
  // Nor does what the app does by itself, such as at its start.
  add(ownWork.queue);
  assert.deepEqual(handOut(1), [ownWork.queue]);
  add("acme", 100);
  assert.deepEqual(handOut(4), ["acme", "acme", "acme", "acme"]);
});

test("strangers keep the last fifth free for the only company, for a minute after it asked", () => {
  const { queue, add, handOut, pass } = made(5);
  add("acme");
  handOut(1);
  queue.release({ queue: "acme" });
  add(strangers, 100);
  assert.equal(handOut().length, 4);
  pass(60_000);
  assert.equal(handOut(1).length, 1);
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
    queue.release({ queue: back });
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
    queue.release({ queue: name });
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

test("a job waits behind the requests of its company, but while one waits, every tenth turn is for a job", () => {
  const { add, addJobs, handOut } = made(100);
  addJobs("acme", 2, true); // They had a connection before, and that does not count for a job.
  addJobs("acme", 1);
  add("acme", 27);
  add("acme", 3, true);
  const turns = handOut();
  assert.equal(turns.length, 33);
  const jobsAt = turns.flatMap((name, index) => (name.startsWith("job") ? [index + 1] : []));
  assert.deepEqual(jobsAt, [10, 20, 30]);
  assert.deepEqual(turns.slice(0, 4), ["acme further", "acme further", "acme further", "acme"]);
});

test("S-056.1 (S) an import by jobs takes every tenth turn from the people of its company, and never half of the connections", () => {
  for (const jobsChange of [true, false]) {
    const { queue } = made(10);
    for (let one = 0; one < 200; one += 1) {
      queue.add(`request ${one}`, { queue: "acme", isChange: !jobsChange });
      queue.add(`job ${one}`, { queue: "acme", isJob: true, isChange: jobsChange });
    }
    const held: boolean[] = [];
    let jobs = 0;
    for (let turn = 0; turn < 100; turn += 1) {
      const isJob = queue.next()?.startsWith("job") === true;
      jobs += isJob ? 1 : 0;
      held.push(isJob);
      if (held.length === 10) {
        queue.release({ queue: "acme", isChange: held.shift() === jobsChange });
      }
    }
    assert.equal(jobs, 10, `jobs that ${jobsChange ? "change" : "read"}`);
  }
});

test("where no request waits, a job has the next turn, and between companies it counts like a request", () => {
  const { queue, add, addJobs, handOut } = made(10);
  addJobs("acme", 3);
  add("birch", 3);
  assert.deepEqual(handOut(4), ["job of acme", "birch", "job of acme", "birch"]);
  assert.equal(queue.wanted(), 2);
  assert.equal(queue.clear().length, 2);
  assert.equal(queue.hasNext(), false);
});

test("jobs that wait make no request wait shorter, and a job itself always has its whole time", () => {
  for (const [ofRequests, ofJobs, isCrowded] of [
    [0, 200, false],
    [200, 0, true],
  ] as const) {
    const { queue, add, addJobs, handOut, pass } = made(1);
    add("acme", ofRequests + 20);
    addJobs("acme", ofJobs);
    // For 2 seconds, one of them gets a connection every 0.1 seconds.
    for (let turn = 0; turn < 20; turn += 1) {
      handOut(1);
      pass(100);
      queue.release({ queue: "acme" });
    }
    add("acme");
    assert.equal(queue.isCrowded({ queue: "acme" }), isCrowded, `${ofJobs} jobs`);
    assert.equal(queue.isCrowded({ queue: "acme", isJob: true }), false);
  }
});

test("S-056.1 beside 3,000 lists a second, more than ten connections can take, everybody who books gets a turn", () => {
  let now = 0;
  const queue = fairQueue<{ readonly isChange: boolean; readonly cameAt: number }>(10, () => now);
  const ends: { readonly at: number; readonly isChange: boolean }[] = [];
  const waits: number[] = [];
  let free = 10;
  const giveBack = () => {
    const over = ends.filter(({ at }) => at === now);
    for (const { isChange } of over) {
      queue.release({ queue: "acme", isChange });
    }
    free += over.length;
  };
  const come = (isChange: boolean) => queue.add({ isChange, cameAt: now }, { queue: "acme", isChange });
  const handOut = () => {
    for (; free > 0 && queue.hasNext(); free -= 1) {
      const { isChange, cameAt } = queue.next() ?? assert.fail();
      ends.push({ at: now + 5, isChange });
      if (isChange) {
        waits.push(now - cameAt);
      }
    }
  };
  // Each of them has its connection for 5 ms. For a second only lists come, and then a booking every 20 ms too.
  for (; now < 3000; now += 1) {
    giveBack();
    [false, false, false].forEach(come);
    if (now >= 1000 && now < 2000 && now % 20 === 0) {
      come(true);
    }
    handOut();
  }
  assert.equal(waits.length, 50);
  assert.ok(Math.max(...waits) <= 5, `One waited for ${Math.max(...waits)} ms.`);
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

test("what a request has waited before is part of its 2 seconds, and it hears that the server answers", async (t) => {
  const { pool, pass, fill, end, nothing } = world(t, 1);
  const busy = fill();
  let isOver = false;
  const waiting = assert.rejects(pool.use(nothing, undefined, { queue: "acme", waitedMs: 1500 }), {
    code: "database.busy",
  });
  void waiting.then(() => {
    isOver = true;
  });
  await pass(450);
  assert.equal(isOver, false);
  await pass(100);
  assert.equal(isOver, true);
  end();
  await Promise.all([waiting, ...busy]);
});

test("a short wait ends after 0.2 seconds, and says nothing against the server", async (t) => {
  const { pool, pass, seen } = world(t, 1);
  let isOver = false;
  const loop = Array.from({ length: 60 }, async () => {
    while (!isOver) {
      await pool
        .use(() => new Promise<void>((done) => setTimeout(done, 100)), undefined, { queue: "acme" })
        .catch(() => {});
    }
  });
  await pass(2500);
  const asked = seen.asked;
  const why: unknown[] = [];
  const refused = assert.rejects(
    pool.use(async () => {}, undefined, { queue: "acme", onRefused: (reason) => why.push(reason) }),
    { code: "database.busy" },
  );
  await pass(250);
  await refused;
  assert.deepEqual([why, seen.asked], [[{ isShort: true, takesTooMuch: false }], asked]);
  isOver = true;
  await pass(4000);
  await Promise.all(loop);
});
