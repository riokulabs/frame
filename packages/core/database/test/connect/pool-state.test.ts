// RFC 16 rule 51: who hears that the server went away or came back. And a pool that does not try again.
import assert from "node:assert/strict";
import { test } from "node:test";
import { poolOver } from "../../src/connect/pool.ts";
import { notBegun, unavailable } from "../../src/transaction/errors.ts";
import { isGone, world } from "../support/pool-world.ts";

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

test("RFC 16 rule 51: a call that fails late gives no report when the server answered since it began", async (t) => {
  const { pool, pass, set, reports, nothing } = world(t);
  const free = Promise.withResolvers<void>();
  const other = pool.use(() => free.promise);
  set("refuses");
  const late = assert.rejects(pool.use(nothing), isGone);
  await pass(1500);
  free.resolve();
  await other;
  await pass(600);
  await late;
  assert.deepEqual(reports, []);
});

for (const [name, onState] of [
  ["throws", () => assert.fail("of the app")],
  ["rejects", async () => assert.fail("of the app")],
] as const) {
  test(`RFC 16 rule 51: an \`onState\` that ${name} neither changes what the call hears nor ends the process`, async (t) => {
    const { pool, set } = world(t, 2, { onState, triesAgain: false });
    await pool.use(async (connection) => connection.breakOff());
    set("refuses");
    await assert.rejects(
      pool.use(async () => {}),
      isGone,
    );
    // An error that nobody caught would fail this test by now.
    await new Promise(setImmediate);
  });
}

test("RFC 19 rule 18: without `triesAgain`, a call that cannot connect fails at once", async (t) => {
  const { pool, set, seen, nothing } = world(t, 2, { triesAgain: false });
  await pool.use(async (connection) => connection.breakOff());
  set("refuses");
  const made = seen.made;
  await assert.rejects(pool.use(nothing), isGone);
  assert.equal(seen.made, made + 1);
});

test("RFC 16 rule 51: a transaction of another database that hangs inside a call says nothing of this one", async (t) => {
  const { pool, make, reports } = world(t);
  const other = poolOver(async () => make(), make(), {});
  let runs = 0;
  const call = pool.use(async () => {
    runs += 1;
    await other.use(async (connection) => {
      connection.breakOff();
      throw notBegun(unavailable(), "hung");
    });
  });
  await assert.rejects(call, isGone);
  await new Promise(setImmediate);
  assert.deepEqual([runs, reports], [1, []]);
});
