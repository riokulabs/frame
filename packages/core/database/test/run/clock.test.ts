// The time of the database on a server whose own clock is wrong, or is moved. The test has both clocks in its hands.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { DatabaseClock, newIdAt } from "../../src/run/clock.ts";

const hour = 3_600_000;
const noon = Date.parse("2026-12-25T12:00:00.000Z");

/** The clock of this computer is wrong by `offMs`. Each answer takes the next of `took`, and then the last one again. */
function world(t: TestContext, offMs: number, took: (number | "never" | "fails")[]) {
  t.mock.restoreAll();
  t.mock.timers.reset();
  let passed = 0;
  let own = noon + offMs;
  t.mock.method(performance, "now", () => 5000 + passed);
  t.mock.method(Date, "now", () => own + passed);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pass = (ms: number) => {
    passed += ms;
    t.mock.timers.tick(ms);
  };
  const seen = { asked: 0, slow: [] as number[] };
  const clock = new DatabaseClock({
    async ask() {
      seen.asked += 1;
      const next = (took.length > 1 ? took.shift() : took[0]) ?? 0;
      if (next === "never") {
        return new Promise(() => {});
      }
      if (next === "fails") {
        throw new Error("There is no connection.");
      }
      pass(next / 2);
      const moment = noon + passed; // Read in the middle of its way there and back.
      pass(next / 2);
      return moment;
    },
    onSlow: (ms) => seen.slow.push(ms),
  });
  /** How far its time is from that of the database. */
  const off = () => clock.now().getTime() - (noon + passed);
  const move = (ms: number) => {
    own += ms;
  };
  return { clock, seen, pass, move, off, took };
}
const busy = { code: "database.busy" };
const turn = () => new Promise(setImmediate);

test("(S) a server whose clock is an hour off has the time of the database, and goes on without asking", async (t) => {
  for (const wrong of [hour, -hour, 0]) {
    const { clock, seen, pass, off } = world(t, wrong, [20]);
    await clock.start();
    assert.deepEqual([off(), seen.asked, seen.slow], [0, 1, []]);
    pass(14_000);
    assert.equal(clock.ready(), undefined);
    assert.deepEqual([off(), seen.asked], [0, 1]);
  }
});

test("at the start the first quick answer counts, or else the quickest of three, and that is told", async (t) => {
  const second = world(t, hour, [3000, 5, "never"]);
  await second.clock.start();
  assert.deepEqual([second.off(), second.seen.asked, second.seen.slow], [0, 2, []]);
  const { clock, seen, off } = world(t, hour, [3000, 700, "fails"]);
  await clock.start();
  assert.deepEqual([off(), seen.asked, seen.slow], [0, 3, [700]]);
  const none = world(t, 0, ["fails"]);
  await assert.rejects(none.clock.start(), /There is no connection/u);
  assert.throws(() => none.clock.now(), busy);
});

test("with a sign of life, an answer over half a second is dropped, and the last one goes on", async (t) => {
  let shift = 0;
  const { clock, took, off } = world(t, 0, [0]);
  await clock.start();
  const ask = async (ms: number) => {
    took[0] = ms;
    await clock.renew();
    shift = off();
  };
  await ask(400);
  assert.equal(shift, 0);
  const before = clock.now();
  await ask(600);
  assert.equal(clock.now().getTime() - before.getTime(), 600, "it ran on by the counter");
});

test("(S) after a jump of the clock, all wait for one answer, and without any nobody goes on with a wrong time", async (t) => {
  const { clock, seen, pass, move, off, took } = world(t, 0, [0]);
  await clock.start();
  move(900);
  assert.equal(clock.ready(), undefined, "less than a second is no jump");
  for (const by of [hour, -hour]) {
    move(by);
    seen.asked = 0;
    assert.throws(() => clock.now(), busy);
    await Promise.all([clock.ready(), clock.ready(), clock.ready()]);
    assert.deepEqual([off(), seen.asked, clock.ready()], [0, 1, undefined]);
  }
  // A slow answer gives nobody the time while a better one may still come.
  took.splice(0, 1, 700, "never");
  move(hour);
  const early = assert.rejects(Promise.resolve(clock.ready()), busy);
  await turn();
  assert.throws(() => clock.now(), busy);
  pass(2000);
  await early;
  const waiting = [clock.ready(), clock.ready()].map((one) => assert.rejects(Promise.resolve(one), busy));
  await turn();
  pass(1999);
  await turn();
  pass(1);
  await Promise.all(waiting);
  assert.throws(() => clock.now(), busy);
});

test("a new ID has the time that it was given, and nothing else in it is the same twice", () => {
  const ids = [noon - hour, noon, noon + hour].map((moment) => newIdAt(new Date(moment)));
  assert.deepEqual(ids.toReversed().toSorted(), ids);
  for (const id of ids) {
    assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
  }
  assert.equal(Number.parseInt(ids[1]?.slice(0, 13).replace("-", "") ?? "", 16), noon);
  const same = Array.from({ length: 1000 }, () => newIdAt(new Date(noon)));
  assert.equal(new Set(same).size, 1000);
});
