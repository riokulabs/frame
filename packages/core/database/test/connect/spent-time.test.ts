import assert from "node:assert/strict";
import { test } from "node:test";
import { SpentTime } from "../../src/connect/spent-time.ts";

test("S-057.1 the parts of a request are its whole time together, also with two of them beside a statement, and a slow sender is not in it", () => {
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
  const letter = time.measure("letter");
  const mail = time.measure("mail company"); // Inside of the other one.
  pass(40, 5); // The second statement still runs, so this is the time of the database.
  second();
  pass(30.4);
  const bank = time.measure("bank"); // Beside it, and it ends later.
  mail();
  pass(5);
  bank();
  pass(15);
  letter();
  const isThere = time.pause();
  pass(9_000, 800);
  isThere();
  pass(5, 5);
  time.asks();
  const spent = time.end();
  assert.deepEqual(spent, {
    ms: 156,
    waited: 20,
    database: 70,
    measured: 50,
    longest: "mail company",
    rest: 16,
    busy: 20,
    questions: 1,
  });
  pass(1_000);
  time.begin("database")();
  assert.deepEqual(time.end(), spent, "what comes after the beginning of the answer does not count");
});
