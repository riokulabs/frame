// RFC 16 rules 5 and 6 with connections that are made here, so that no test waits.
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { test } from "node:test";
import type { Connection } from "../../src/connect/connect.ts";
import { turnOf } from "../../src/connect/turn.ts";
import { notBegun, unavailable } from "../../src/transaction/errors.ts";
import { isGone, world } from "../support/pool-world.ts";

const isBusy = { name: "DatabaseError", code: "database.busy" };

test("RFC 16 rule 5: a full pool is busy when the server answers, after one question for all", async (t) => {
  const { pool, open, reports, seen, pass, fill, nothing, end } = world(t);
  const held = fill();
  await pass(50);
  const made = seen.made;
  let settled = 0;
  const calls = Array.from({ length: 200 }, () =>
    assert.rejects(pool.use(nothing), isBusy).finally(() => {
      settled += 1;
    }),
  );
  await pass(900);
  assert.equal(seen.made, made, "it asked before a second was over");
  await pass(1000);
  assert.deepEqual([settled, seen.made, open.size], [0, made + 1, 3], "one question, and its connection stays open");
  await pass(100);
  await Promise.all(calls);
  end();
  await Promise.all(held);
  assert.deepEqual(reports, []);
});

test("RFC 16 rule 5: an answer counts for a second, and then the pool asks again", async (t) => {
  const { pool, seen, pass, fill, nothing } = world(t);
  void fill();
  await pass(50);
  const made = seen.made;
  // The first one opens the connection that the others use.
  const questions = () => seen.made - made + seen.asked;
  // It asks at 1000. The second one reaches its second at 1600, and the third one at 2150.
  const first = assert.rejects(pool.use(nothing), isBusy);
  await pass(600);
  const second = assert.rejects(pool.use(nothing), isBusy);
  await pass(550);
  const third = assert.rejects(pool.use(nothing), isBusy);
  await pass(850);
  assert.equal(questions(), 1);
  await pass(300);
  assert.deepEqual([questions(), seen.made - made], [2, 1]);
  await pass(1000);
  await Promise.all([first, second, third]);
});

test("a full pool is busy also while somebody hangs on the connection beside it, which both use otherwise", async (t) => {
  const { pool, open, pass, fill, nothing } = world(t);
  void fill();
  await pass(50);
  const hanging = Promise.withResolvers<void>();
  const beside = pool.spare.use(() => hanging.promise);
  const first = assert.rejects(pool.use(nothing), isBusy);
  await pass(2100);
  await first;
  assert.equal(open.size, 3, "that of the question is closed again");
  hanging.resolve();
  await beside;
  const second = assert.rejects(pool.use(nothing), isBusy);
  await pass(2100);
  await second;
  assert.equal(open.size, 3, "the question used the one that was there");
});

for (const [name, behaviour, expected] of [
  ["hangs", "hangs", isGone],
  ["refuses every connection", "refuses", isGone],
  ["has too many connections, PostgreSQL", { code: "53300" }, isBusy],
  ["has too many connections, MariaDB", { code: 1040 }, isBusy],
  ["has too many connections of this account, MariaDB", { code: 1203 }, isBusy],
  ["shuts down", { code: "57P03" }, isGone],
] as const) {
  test(`RFC 16 rule 5: a full pool, and the server ${name}`, async (t) => {
    const { pool, open, pass, fill, nothing, set } = world(t);
    void fill();
    await pass(50);
    set(behaviour);
    const calls = Array.from({ length: 200 }, () => assert.rejects(pool.use(nothing), expected));
    await pass(2100);
    await Promise.all(calls);
    // That of the question is still being opened, on a server that hangs.
    assert.equal(open.size, behaviour === "hangs" ? 3 : 2);
  });
}

test("RFC 16 rule 5: a call that finds no connection again and again asks once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let asked = 0;
  const ask = async () => {
    asked += 1;
    return { answers: true };
  };
  const turn = turnOf({ ask, known: () => undefined }, [], 2000);
  t.mock.timers.tick(1000);
  for (const _ of [1, 2, 3]) {
    assert.equal(turn.retry(unavailable()), true);
  }
  assert.equal(asked, 1);
  // It had a connection meanwhile, so what was asked before no longer counts.
  turn.hold();
  assert.equal(turn.retry(unavailable()), true);
  assert.equal(asked, 2);
  await new Promise(setImmediate);
  t.mock.timers.tick(1000);
  assert.throws(() => turn.signal.throwIfAborted(), isBusy);
  turn.end();
});

test("RFC 16 rule 5: no place is lost by calls that came too late or broke", async (t) => {
  const { pool, pass, fill, nothing, set, end } = world(t, 10);
  const held = fill();
  await pass(50);
  const late = Array.from({ length: 10 }, () => assert.rejects(pool.use(nothing)));
  await pass(2100);
  await Promise.all(late);
  end();
  await Promise.all(held);
  set("refuses");
  const broken = Array.from({ length: 10 }, () =>
    assert.rejects(
      pool.use(async (connection) => {
        connection.breakOff();
        throw unavailable();
      }),
      isGone,
    ),
  );
  await Promise.all(broken);
  set("answers");
  await pass(5000);
  await pool.use(nothing);
  await pass(8500); // All connections broke, so the pool begins with one, and may have ten again only after a while.
  let together = 0;
  const all = Promise.withResolvers<void>();
  const calls = Array.from({ length: 10 }, () =>
    pool.use(async () => {
      together += 1;
      if (together === 10) {
        all.resolve();
      }
      await all.promise;
    }),
  );
  await pass(100);
  assert.equal(together, 10);
  await Promise.all(calls);
});

test("RFC 16 rule 26: a call that is aborted while it waits hears it at once, and leaves nothing behind", async (t) => {
  const { pool, open, pass, fill, nothing, end } = world(t);
  const held = fill();
  await pass(50);
  const stop = new AbortController();
  const reason = new Error("The caller went away.");
  const call = assert.rejects(pool.use(nothing, stop.signal), (error) => error === reason);
  await pass(50);
  stop.abort(reason);
  await call;
  await assert.rejects(pool.use(nothing, stop.signal), (error) => error === reason);
  end();
  await Promise.all(held);
  const other = new AbortController();
  await Promise.all([pool.use(nothing, other.signal), pool.use(nothing, other.signal)]);
  assert.equal(getEventListeners(other.signal, "abort").length, 0);
  assert.equal(open.size, 2);
});

/** Breaks the connection before the transaction began. */
const breaks = async (connection: Connection) => {
  connection.breakOff();
  throw notBegun(unavailable(), "broke");
};

test("RFC 16 rule 6: a connection that breaks before the transaction began is replaced, one that breaks later is not", async (t) => {
  const { pool, pass, reports } = world(t);
  let tries = 0;
  const call = pool.use(async (connection) => {
    tries += 1;
    return tries < 3 ? breaks(connection) : "done";
  });
  await pass(500);
  assert.equal(await call, "done");
  assert.equal(tries, 3);

  let later = 0;
  const failing = pool.use(async (connection) => {
    later += 1;
    connection.breakOff();
    throw unavailable();
  });
  await assert.rejects(failing, isGone);
  assert.equal(later, 1);
  assert.deepEqual(reports, []);
});

test("RFC 16 rules 6 and 47: a transaction that hangs at its start is not begun again", async (t) => {
  const { pool } = world(t);
  let tries = 0;
  const call = pool.use(async (connection) => {
    tries += 1;
    connection.breakOff();
    throw notBegun(unavailable(), "hung");
  });
  await assert.rejects(call, isGone);
  assert.equal(tries, 1);
});

test("RFC 16 rule 6: a password that is refused is not tried again", async (t) => {
  const { pool, pass, set, seen } = world(t);
  await pool.use(async (connection) => connection.breakOff());
  set({ code: "28P01" });
  const made = seen.made;
  await assert.rejects(
    pool.use(async () => {}),
    { ...isGone, cause: { code: "28P01" } },
  );
  await pass(500);
  assert.equal(seen.made, made + 1);
});
