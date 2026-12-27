import assert from "node:assert/strict";
import { test } from "node:test";
import { SpentTime } from "../../src/connect/spent-time.ts";

test("S-057.1 the parts of a request are its whole time together, also with two statements at once, and a slow sender is not in it", () => {
  const clock = { at: 5_000, busy: 700 };
  const time = new SpentTime({ now: () => clock.at, busy: () => clock.busy });
  const pass = (ms: number, busy = 0) => {
    clock.at += ms;
    clock.busy += busy;
  };
  pass(10.4, 10.4); // Its checks.
  const hasWaited = time.begin("waited");
  pass(20.4);
  hasWaited();
  const [first, second] = [time.begin("database"), time.begin("database")];
  pass(30);
  first();
  first(); // Nothing ends twice.
  const measured = time.begin("measured");
  pass(40, 5); // The second statement still runs, so this is the time of the database.
  second();
  pass(50.4);
  measured();
  const isThere = time.pause();
  pass(9_000, 800);
  isThere();
  pass(5, 5);
  time.asks();
  const spent = time.end();
  assert.deepEqual(spent, { ms: 156, waited: 20, database: 70, measured: 50, rest: 16, busy: 20, questions: 1 });
  pass(1_000);
  time.begin("database")();
  assert.deepEqual(time.end(), spent, "what comes after the beginning of the answer does not count");
});
