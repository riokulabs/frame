// When a pool opens a connection, and when it closes one: a server that is slow, away or full (RFC 16). No test waits.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Connection } from "../../src/connect/connect.ts";
import { poolOver } from "../../src/connect/pool.ts";
import { isGone, world } from "../support/pool-world.ts";

const isBusy = { name: "DatabaseError", code: "database.busy" };
const breaks = async (connection: { breakOff: () => void }) => connection.breakOff();
/** Fixes the random part of each pause: 0 for half of its limit, and almost 1 for all of it. */
const withChance = (t: TestContext, chance: number) => t.mock.method(Math, "random", () => chance);

test("a connection that is ready too late for its caller is there for the next one", async (t) => {
  const { pool, set, pass, seen, nothing } = world(t);
  await pool.use(breaks);
  set({ slow: 3000 });
  const first = assert.rejects(pool.use(nothing), isGone);
  await pass(2100);
  await first;
  await pass(1000);
  set("answers");
  const made = seen.made;
  await pool.use(nothing);
  assert.equal(seen.made, made, "it took the connection of the first try");
});

test("a connection that comes after the pool was closed is closed too", async (t) => {
  const { make, open, pass, nothing } = world(t);
  const late = Promise.withResolvers<Connection>();
  const pool = poolOver(() => late.promise, make(), {});
  await pool.use(breaks);
  const call = assert.rejects(pool.use(nothing), isGone);
  await pool.close(AbortSignal.abort());
  await call;
  const before = open.size;
  late.resolve(make());
  await pass(50);
  assert.equal(open.size, before);
});

test("connections and tries are together never more than max", async (t) => {
  const { pool, set, pass, open, nothing } = world(t, 3);
  await pool.use(breaks);
  set("hangs");
  for (let round = 0; round < 10; round += 1) {
    const calls = Array.from({ length: 20 }, () => assert.rejects(pool.use(nothing), isGone));
    await pass(2100);
    await Promise.all(calls);
    assert.ok(open.size <= 4, `${open.size}: three, and the one for the question`);
  }
});

for (const [name, chance, expected] of [
  ["the longest", 0.999_999, [100, 300, 700, 1500, 3100, 6300, 11_300, 16_300]],
  ["the shortest", 0, [50, 150, 350, 750, 1550, 3150, 5650, 8150, 10_650, 13_150, 15_650, 18_150]],
] as const) {
  test(`tries have growing pauses, here ${name}, however many wait`, async (t) => {
    withChance(t, chance);
    const { pool, set, pass, seen, nothing } = world(t, 10);
    await pool.use(breaks);
    set("refuses");
    const times: number[] = [];
    const before = seen.made;
    const calls: Promise<void>[] = [];
    for (let ms = 0; ms < 18_500; ms += 50) {
      if (ms % 500 === 0) {
        calls.push(...Array.from({ length: 5 }, () => assert.rejects(pool.use(nothing), isGone)));
      }
      const made = seen.made;
      await pass(50);
      if (seen.made > made) {
        times.push(ms);
      }
    }
    await pass(2000);
    await Promise.all(calls);
    assert.equal(times.length, expected.length, `${times}`);
    // Five wait at the beginning, before anybody knows that the server is away. After that, one try at a time.
    assert.ok(seen.made - before <= 5 + expected.length + 1, `${seen.made - before} tries`);
    for (const [index, time] of times.entries()) {
      assert.ok(Math.abs(time - (expected[index] ?? 0)) <= 50 * (index + 1), `${times}`);
    }
  });
}

test("nobody waits, so nobody tries, and the first caller after that does not wait for a pause", async (t) => {
  const { pool, set, pass, seen, nothing } = world(t);
  await pool.use(breaks);
  set("refuses");
  const call = assert.rejects(pool.use(nothing), isGone);
  await pass(2100);
  await call;
  const made = seen.made;
  await pass(60_000);
  assert.equal(seen.made, made);
  set("answers");
  await pool.use(nothing);
  assert.equal(seen.made, made + 1);
});

test("a password that is refused is told to each caller at once, with one try for all", async (t) => {
  const { pool, set, pass, seen, nothing } = world(t, 10);
  await pool.use(breaks);
  set({ code: "28P01" });
  const refused = { ...isGone, cause: { code: "28P01" } };
  await assert.rejects(pool.use(nothing), refused);
  const made = seen.made;
  await Promise.all(Array.from({ length: 200 }, () => assert.rejects(pool.use(nothing), refused)));
  assert.equal(seen.made, made);
  // Somebody has put it right.
  set("answers");
  await pass(200);
  await pool.use(nothing);
});

test("while tries fail, what the server said is the answer, and nobody asks it beside that", async (t) => {
  const { pool, set, pass, seen, nothing } = world(t, 1);
  withChance(t, 0.999_999);
  await pool.use(breaks);
  set({ code: "53300" });
  const calls = Array.from({ length: 20 }, () => assert.rejects(pool.use(nothing), isBusy));
  const made = seen.made;
  await pass(2100);
  await Promise.all(calls);
  assert.equal(seen.made - made, 4, "at 100, 300, 700 and 1500 milliseconds");
});

test("a start in normal times opens as many as it needs, and after an outage a process begins with one", async (t) => {
  const { pool, set, pass, open, nothing } = world(t, 10);
  const end = Promise.withResolvers<void>();
  const all = Array.from({ length: 10 }, () => pool.use(() => end.promise));
  await pass(50);
  assert.equal(open.size, 10);
  end.resolve();
  await Promise.all(all);

  for (const connection of [...open]) {
    connection.breakOff();
  }
  set("refuses");
  await assert.rejects(Promise.all([pool.use(nothing), pass(2100)]), isGone);
  await pass(5000);
  set("answers");
  const later = Promise.withResolvers<void>();
  const wait = () => Array.from({ length: 10 }, () => pool.use(() => later.promise).catch(() => {}));
  const calls = wait();
  const sizes: number[] = [];
  for (const ms of [100, 4700, 200, 1000, 1000, 1000]) {
    await pass(ms);
    calls.push(...wait());
    await pass(50);
    // One more is for the question, once somebody has waited a second.
    sizes.push(open.size - (ms === 100 ? 0 : 1));
  }
  assert.deepEqual(sizes, [1, 1, 2, 4, 8, 10]);
  later.resolve();
  await pass(2100);
  await Promise.all(calls);
});

for (const max of [1, 10]) {
  test(`a server that takes connections and never answers is found within 5 seconds of its return, with ${max} places`, async (t) => {
    const { pool, set, pass, open, seen, nothing } = world(t, max);
    set("hangs");
    await pool.use(breaks);
    const calls: Promise<void>[] = [];
    for (let ms = 0; ms < 30_000; ms += 500) {
      calls.push(...Array.from({ length: 20 }, () => assert.rejects(pool.use(nothing), isGone)));
      await pass(500);
      assert.ok(open.size <= 3, `${open.size}: two tries, and the one for the question`);
    }
    await pass(2100);
    await Promise.all(calls);
    set("answers");
    const made = seen.made;
    const waiting = pool.use(nothing).catch(() => pool.use(nothing).catch(() => pool.use(nothing)));
    await pass(5050);
    await waiting;
    assert.ok(seen.made > made);
  });
}

test("a server that needs 10 seconds for a connection gives one after 10 seconds, although newer tries come and go", async (t) => {
  const { pool, set, pass, open, nothing } = world(t, 10);
  set({ slow: 10_000 });
  await pool.use(breaks);
  const calls: Promise<void>[] = [];
  const load = async (ms: number) => {
    for (let passed = 0; passed < ms; passed += 500) {
      calls.push(pool.use(nothing).catch(() => {}));
      await pass(500);
    }
  };
  await load(9500);
  assert.equal(open.size, 0);
  await load(1000);
  assert.ok(open.size > 0);
  await pool.close(AbortSignal.abort());
  await Promise.all(calls);
});

test("after the last connection was closed because nobody used it, ten callers get ten at once", async (t) => {
  const { pool, pass, open } = world(t, 10);
  await pass(30_100);
  assert.equal(open.size, 0);
  const end = Promise.withResolvers<void>();
  const calls = Array.from({ length: 10 }, () => pool.use(() => end.promise));
  await pass(50);
  assert.equal(open.size, 10);
  end.resolve();
  await Promise.all(calls);
});

for (const noticed of [0, 9]) {
  test(`a process whose connections all broke begins with one, also when the server is there again at once and ${noticed} callers noticed`, async (t) => {
    const { pool, pass, open } = world(t, 10);
    const end = Promise.withResolvers<void>();
    const later = Promise.withResolvers<void>();
    const calls = Array.from({ length: noticed }, () => pool.use(() => end.promise));
    // Busy with something else, so they notice only at the end that their connections broke.
    const busy = Array.from({ length: 10 - noticed }, () => pool.use(() => later.promise));
    await pass(50);
    for (const connection of [...open]) {
      connection.breakOff();
    }
    end.resolve();
    await Promise.all(calls);
    const after = Array.from({ length: 10 }, () => pool.use(() => later.promise).catch(() => {}));
    await pass(900);
    assert.equal(open.size, 1);
    later.resolve();
    await Promise.all([...busy, ...after]);
  });
}

for (const slow of [7500, 10_000]) {
  test(`a server that is back and needs ${slow} ms for a connection gets the process going again`, async (t) => {
    const { pool, set, pass, open, seen } = world(t, 10);
    await pool.use(breaks);
    set("refuses");
    const calls: Promise<void>[] = [];
    const load = async (ms: number) => {
      for (let passed = 0; passed < ms; passed += 500) {
        calls.push(...Array.from({ length: 20 }, () => pool.use(() => pass(0)).catch(() => {})));
        await pass(500);
      }
    };
    await load(20_000);
    const made = seen.made;
    set({ slow });
    // The longest pause, and the time of one try.
    await load(5000 + slow + 500);
    assert.ok(open.size > 0);
    await load(20_000);
    assert.equal(open.size, 11, "ten, and the one for the question");
    // The first connection ends the tries that began after it, at most one for each shortest pause.
    const givenUp = seen.made - made - 11;
    assert.ok(givenUp <= slow / 2500, `${givenUp} tries were given up`);
    await pass(3000);
    await Promise.all(calls);
    await pool.close(AbortSignal.abort());
  });
}

test("the caller has the answer before its connection is cleaned, and the next one waits for that", async (t) => {
  const { pool, set, pass, seen, nothing } = world(t, 1);
  set({ slow: 800 });
  await pool.use(nothing); // Not a millisecond has passed.
  let isDone = false;
  const next = pool.use(async () => {
    isDone = true;
  });
  await pass(700);
  assert.equal(isDone, false);
  await pass(200);
  await next;
  assert.equal(seen.made, 0);
});

test("one caller after another needs one connection, although each is still being cleaned", async (t) => {
  const { pool, set, pass, seen, open, nothing } = world(t, 10);
  set({ slow: 50 });
  for (let count = 0; count < 20; count += 1) {
    await Promise.all([pool.use(nothing), pass(100)]);
  }
  assert.deepEqual([seen.made, open.size], [0, 1]);
  // Cleaning that takes long is no reason to wait, as long as there are places.
  set({ slow: 500 });
  await pool.use(nothing);
  const next = pool.use(nothing);
  await pass(700);
  await next;
  assert.equal(seen.made, 1);
});

test("a connection that nobody used for 30 seconds is closed, also the last one, and one that is needed is not", async (t) => {
  const { pool, pass, seen, open, nothing } = world(t, 10);
  await Promise.all(Array.from({ length: 5 }, () => pool.use(async () => pass(50))));
  assert.equal(open.size, 5);
  const [made, last] = [seen.made, [...open].at(-1)];
  // The one that was used last goes out first, so the four others grow old.
  for (let seconds = 0; seconds < 40; seconds += 2) {
    await pool.use(nothing);
    await pass(2000);
  }
  assert.deepEqual([open.size, seen.made], [1, made]);
  await pass(30_100);
  assert.equal(open.size, 0);
  await pool.use(nothing);
  assert.deepEqual([open.size, open.has(last as never)], [1, false]);
});

test("20 processes with 10 places each, and room for 60: all have a connection within 10 seconds, and keep one", async (t) => {
  let isAway = false;
  const total = () => worlds.reduce((sum, { open }) => sum + open.size, 0);
  const worlds = Array.from({ length: 20 }, (_, index) => world(t, 10, {}, index === 0));
  const pass = worlds[0]?.pass ?? assert.fail();
  let made = 0;
  for (const { limit } of worlds) {
    limit(() => {
      made += 1;
      return isAway ? "refuses" : total() >= 60 ? { code: "53300" } : "answers";
    });
  }
  const served = worlds.map(() => 0);
  const calls: Promise<void>[] = [];
  /** Each process has more to do than its ten connections can take. */
  const load = async (ms: number) => {
    for (let passed = 0; passed < ms; passed += 100) {
      for (const [index, { pool }] of worlds.entries()) {
        for (let count = 0; count < 5; count += 1) {
          const work = pool.use(async () => {
            served[index] = (served[index] ?? 0) + 1;
            const { promise, resolve } = Promise.withResolvers<void>();
            setTimeout(resolve, 300);
            await promise;
          });
          calls.push(work.catch(() => {}));
        }
      }
      await pass(100);
    }
  };
  await load(2000);
  isAway = true;
  for (const { open } of worlds) {
    for (const connection of [...open]) {
      connection.breakOff();
    }
  }
  await load(25_000);
  made = 0;
  await load(5000);
  assert.ok(made < 5 * 200, `${made} tries in the last 5 seconds of the outage`);
  isAway = false;
  await load(10_000);
  served.fill(0);
  await load(5000);
  assert.deepEqual(
    served.filter((count) => count === 0),
    [],
    `${served}`,
  );
  assert.ok(total() <= 60);
  await pass(3000);
  await Promise.all(calls);
});
