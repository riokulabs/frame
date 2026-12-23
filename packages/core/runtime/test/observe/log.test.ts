import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import type { EventName, LogEvent } from "../../src/observe/events.ts";
import { type About, type LogOptions, makeLog, type Output } from "../../src/observe/log.ts";

const id = "0197f0c2-0000-7000-8000-000000000001";
const request = "0af7651916cd43dd8448eb211c80319c";
const address = "ana@example.com";
const names = { action: new Set(["booking.create"]), job: new Set(["mail.send"]), plugin: new Set(["mail"]) };
const words = ["accepted", 'a "quote" and a \\', "a\nb", "\u001b[2J", "\u202e\u2028\u007f\u0085", "\ud800", "é 😀"];
const sent: LogEvent = {
  level: "info",
  values: { attempt: "integer", share: "number", isLast: "boolean", record: "id", result: words },
};
const begins = Date.UTC(2027, 0, 14, 9, 12, 44, 120);

/** Like standard output. `fails` gives the error for each write in turn. Nothing is written while it is held. */
function logOf({ fails = [], ...options }: Partial<LogOptions> & { fails?: (string | undefined)[] } = {}) {
  let text = "";
  let waiting: { chunk: string; done: (error?: Error | null) => void }[] = [];
  let isHeld = false;
  /** Writes what waits, or only so many. */
  const goOn = async (most?: number) => {
    isHeld = most !== undefined;
    for (let count = 0; waiting.length > 0 && count !== most; count += 1) {
      const [first, ...others] = waiting;
      waiting = others;
      const code = fails.shift();
      text += code === undefined ? first?.chunk : "";
      first?.done(code === undefined ? null : Object.assign(new Error(code), { code }));
      await nextTurn();
    }
  };
  const output: Output = {
    get writableLength() {
      return waiting.reduce((sum, { chunk }) => sum + chunk.length, 0);
    },
    write: (chunk, done) => {
      waiting.push({ chunk, done });
      if (!isHeld && waiting.length === 1) {
        goOn();
      }
    },
    on: () => {},
  };
  const log = makeLog({ release: "2027.1.3", names, output, now: () => begins, ...options });
  const hold = () => {
    isHeld = true;
  };
  const lines = () => text.split("\n").slice(0, -1);
  const entries = () => lines().map((line) => JSON.parse(line));
  return { log, lines, entries, goOn, hold };
}

/** The entry for this, without what every entry has. */
function partsOf(about: About, event = sent) {
  const { log, entries } = logOf();
  log.addStated("mail.sent", event, about);
  const [{ time, level, event: name, release, ...parts }] = entries() as [Record<string, unknown>];
  assert.deepEqual([time, level, name, release], ["2027-01-14T09:12:44.120Z", event.level, "mail.sent", "2027.1.3"]);
  return parts;
}

test("RFC 30 rules 5 to 7: an entry is one line, and gives back each value that went in", () => {
  const about = {
    ...{ request, run: request, workspace: id, caller: `member:${id}`, action: "booking.create", job: "mail.send" },
    ...{ plugin: "mail", error: { at: ["actions/booking.ts:41:18"] } },
  };
  assert.deepEqual(partsOf(about), about);
  for (const result of words) {
    const values = { attempt: 2, share: 0.5, isLast: false, record: id, result };
    const { log, lines, entries } = logOf();
    log.addStated("mail.sent", sent, { values });
    assert.equal(lines().length, 1);
    assert.match(lines()[0] ?? "", /^[ -~]+$/);
    assert.deepEqual(entries()[0].values, values);
  }
  assert.deepEqual(partsOf({}), {}); // What is absent is not there at all.
});

test("RFC 30 rule 7: a name that nobody knows, and an ID in another form, are nowhere in the entry", () => {
  const wrong = { request: address, run: `${request}0`, workspace: address, caller: `member:${address}` };
  assert.deepEqual(partsOf({ ...wrong, action: address, job: address, plugin: address }), {});
  // An object that looks right as a text would be written as it is.
  const shownAs = (text: string) => ({ toString: () => text, mail: address }) as unknown as string;
  const objects = { request: shownAs(request), run: shownAs(request), workspace: shownAs(id) };
  assert.deepEqual(partsOf({ ...objects, caller: shownAs(`member:${id}`), action: shownAs("booking.create") }), {});
});

test("RFC 30 rule 10: an event that is not in the table does not compile, and forced through it shows nothing", () => {
  const { log, entries } = logOf();
  // @ts-expect-error: there is no such event.
  log.add("booking.failed");
  log.add(address as EventName, { plugin: "mail", values: { [address]: 1 } });
  log.add("toString" as EventName);
  assert.deepEqual(
    entries().map(({ event, plugin, leftOut }) => [event, plugin, leftOut]),
    [
      ["log.unknown_event", undefined, undefined],
      ["log.unknown_event", "mail", 1],
      ["log.unknown_event", undefined, undefined],
    ],
  );
});

test("RFC 30 rule 16: a value that is not stated or does not fit is only counted, and none of its code runs", () => {
  const runs = () => assert.fail("this may not run");
  const loop: Record<string, unknown> = {};
  loop.self = loop;
  const wrong: [values: unknown, leftOut: number][] = [
    [{ attempt: 1.5, share: Number.NaN, isLast: "true", record: address, result: address }, 5],
    [{ attempt: 2 ** 53, share: Number.POSITIVE_INFINITY, isLast: 0, record: id.toUpperCase(), result: 1 }, 5],
    [{ [address]: 1, to: address }, 2],
    [{ constructor: address, toString: address }, 2],
    [{ attempt: { toJSON: runs, valueOf: runs }, record: { toString: runs } }, 2],
    [Object.defineProperty({}, "attempt", { get: runs, enumerable: true }), 1],
    [{ attempt: loop, result: [words[0]] }, 2],
    [new Proxy({}, { ownKeys: runs, get: runs, getOwnPropertyDescriptor: runs }), 1],
    [{ attempt: new Proxy({}, { get: runs }), toJSON: runs }, 2],
    [address, 1],
    [null, 1],
  ];
  for (const [values, leftOut] of wrong) {
    assert.deepEqual(partsOf({ values }), { leftOut });
  }
  assert.deepEqual(partsOf({ values: { attempt: 2, to: address } }), { values: { attempt: 2 }, leftOut: 1 });
  assert.deepEqual(partsOf({ values: { attempt: undefined } }), {});
  assert.deepEqual(partsOf({ values: { attempt: 1 } }, { level: "warn" }), { leftOut: 1 });
});

test("RFC 30 rules 20 and 21: what does not fit is dropped and counted, once for each gap", async () => {
  let time = begins;
  const { log, entries, hold, goOn } = logOf({ now: () => time });
  // Each entry has a little more than 1,000,000 bytes, so 7 of them can wait.
  const large = { error: { at: ["x".repeat(1_000_000)] } };
  for (const gap of [1, 2]) {
    hold();
    for (let count = 0; count < 9; count += 1) {
      log.add("action.output_cut", large);
      time += 1_000;
    }
    await goOn(3); // More than 4,000,000 bytes still wait.
    assert.deepEqual(log.state(), { isClosed: false, dropped: 2 });
    await goOn();
    assert.deepEqual(log.state(), { isClosed: false, dropped: 0 });
    const all = entries();
    assert.equal(all.length, gap * 8);
    const missing = all.filter(({ event }) => event === "log.missing");
    assert.deepEqual(missing.at(-1).values, { dropped: 2, seconds: 2 });
    assert.equal(missing.length, gap);
  }
  // One that is larger than what may wait.
  log.add("action.output_cut", { error: { at: ["x".repeat(8_000_000)] } });
  assert.equal(log.state().dropped, 1);
  log.add("action.output_cut");
  await nextTurn();
  assert.deepEqual(entries().at(-1).values, { dropped: 1, seconds: 0 });
});

test("RFC 30 rule 23: after an error of a write the next entry is tried, on a line of its own", async () => {
  const { log, lines } = logOf({ fails: ["ENOSPC", "ENOSPC", undefined, "ENOSPC"] });
  const add = async () => {
    log.add("action.output_cut");
    await nextTurn();
  };
  await add();
  await add();
  assert.equal(log.state().dropped, 2);
  await add(); // This one arrives. What tells of the two others does not, so they still count.
  assert.deepEqual(log.state(), { isClosed: false, dropped: 2 });
  await add();
  const [blank, first, again, second, missing, ...others] = lines();
  assert.deepEqual([blank, again, others], ["", "", []]);
  assert.deepEqual(
    [first, second].map((line) => JSON.parse(line ?? "").event),
    Array(2).fill("action.output_cut"),
  );
  assert.deepEqual(JSON.parse(missing ?? "").values, { dropped: 2, seconds: 0 });
});

test("RFC 30 rule 23: a closed output is not written to again", async () => {
  for (const code of ["EPIPE", "ECONNRESET"]) {
    const fails = [code, "a second write"];
    const { log } = logOf({ fails });
    log.add("action.output_cut");
    await nextTurn();
    log.add("action.output_cut");
    await nextTurn();
    assert.deepEqual([fails, log.state().isClosed], [["a second write"], true]);
  }
});

test("RFC 30 rule 22: the end waits until everything is written", async () => {
  const { log, entries, hold, goOn } = logOf();
  await log.end(); // Nothing waits.
  hold();
  log.add("action.output_cut");
  log.add("action.hook_skipped");
  let hasEnded = false;
  const end = log.end().then(() => {
    hasEnded = true;
  });
  await nextTurn();
  assert.equal(hasEnded, false);
  await goOn();
  await end;
  assert.equal(entries().length, 2);
});
