// RFC 16 rules 5, 6 and 51 with connections that are made here, so that no test waits.
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { type TestContext, test } from "node:test";
import type { Connection } from "../../src/connect/connect.ts";
import { poolOver } from "../../src/connect/pool.ts";
import { turnOf } from "../../src/connect/turn.ts";
import { notBegun, unavailable } from "../../src/transaction/errors.ts";

const isGone = { name: "DatabaseError", code: "database.unavailable" };
const isBusy = { name: "DatabaseError", code: "database.busy" };
type Behaviour = "answers" | "hangs" | { readonly code: string | number } | "refuses";

/** A server whose behaviour a test changes. It counts the connections that are open. */
function world(t: TestContext, max = 2) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const open = new Set<Connection>();
  const reports: unknown[] = [];
  const seen = { made: 0 };
  let now: Behaviour = "answers";
  const make = (): Connection => {
    let works = true;
    const breakOff = () => {
      works = false;
      open.delete(connection);
    };
    const connection: Connection = {
      ...{ breakOff, works: () => works, clean: async () => {}, end: async () => breakOff() },
      query: async () => ({ rows: [], columns: [], types: [], count: 0 }),
    };
    open.add(connection);
    return connection;
  };
  const connect = async (signal?: AbortSignal): Promise<Connection> => {
    seen.made += 1;
    if (now === "hangs") {
      const { promise, reject } = Promise.withResolvers<never>();
      const connection = make();
      signal?.addEventListener("abort", () => {
        connection.breakOff();
        reject(signal.reason);
      });
      return promise;
    }
    if (now === "answers") {
      return make();
    }
    throw unavailable(now === "refuses" ? undefined : now);
  };
  const pool = poolOver(connect, make(), { max, onState: (state) => reports.push(state) });
  /** Lets `ms` pass in small steps, so that what waits for a promise goes on in between. */
  const pass = async (ms: number) => {
    for (let left = ms; left > 0; left -= 50) {
      await new Promise(setImmediate);
      t.mock.timers.tick(50);
    }
    await new Promise(setImmediate);
  };
  const end = Promise.withResolvers<void>();
  /** Takes every connection, and keeps it until `end`. */
  const fill = () => Array.from({ length: max }, () => pool.use(() => end.promise));
  const nothing = async () => {};
  return {
    ...{ pool, open, reports, seen, pass, fill, nothing, end: end.resolve },
    set: (next: Behaviour) => {
      now = next;
    },
  };
}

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
  assert.deepEqual([settled, seen.made, open.size], [0, made + 1, 2], "one question, and its connection is closed");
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
  const questions = () => seen.made - made;
  // It asks at 1000. The second one reaches its second at 1600, and the third one at 2150.
  const first = assert.rejects(pool.use(nothing), isBusy);
  await pass(600);
  const second = assert.rejects(pool.use(nothing), isBusy);
  await pass(550);
  const third = assert.rejects(pool.use(nothing), isBusy);
  await pass(850);
  assert.equal(questions(), 1);
  await pass(300);
  assert.equal(questions(), 2);
  await pass(1000);
  await Promise.all([first, second, third]);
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
    assert.equal(open.size, 2, "the connection for the question is closed");
  });
}

test("RFC 16 rule 5: a call that finds no connection again and again asks once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let asked = 0;
  const turn = turnOf(async () => {
    asked += 1;
    return { answers: true };
  }, []);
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

test("RFC 16 rule 51: away under many calls gives two reports, with the code of the server", async (t) => {
  const { pool, pass, set, reports, nothing } = world(t);
  await pool.use(async (connection) => connection.breakOff());
  set({ code: "57P03" });
  const calls = () => Array.from({ length: 50 }, () => pool.use(nothing).catch(() => {}));
  const away = [...calls()];
  await pass(700);
  away.push(...calls());
  await pass(4000);
  await Promise.all(away);
  assert.deepEqual(reports, [{ works: false, code: "57P03" }]);
  // Some of these began before it was back.
  const back = calls();
  await pass(1000);
  set("answers");
  back.push(...calls());
  await pass(3000);
  await Promise.all(back);
  assert.deepEqual(reports, [{ works: false, code: "57P03" }, { works: true }]);
});
