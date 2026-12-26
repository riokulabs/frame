// The state of a running app: since when a part is as it is, a part that does not answer, and many questions at once.
import assert from "node:assert/strict";
import { test } from "node:test";
import { logLook } from "../../src/state/parts.ts";
import { watchState } from "../../src/state/state.ts";
import { type Found, WatchedPart } from "../../src/state/watched.ts";

type Part = { readonly status: "ok" | "problem" | "unknown"; readonly since?: string; readonly code?: string };
const unknown = { status: "unknown" } as const;
const minute = (count: number) => Date.UTC(2026, 0, 5, 9, count);
const shown = (count: number) => new Date(minute(count)).toISOString();

test("since when a part is as it is stays until it changes, and is absent if it was so before the start", async () => {
  let now = 0;
  let found: Found<Part> = { status: "ok" };
  const part = new WatchedPart<Part>(() => found, unknown, { answerMs: 1_000, now: () => minute(now) });
  const steps: [Found<Part>, Part][] = [
    [{ status: "ok" }, { status: "ok" }],
    [{ status: "ok" }, { status: "ok" }],
    [
      { status: "problem", code: "a" },
      { status: "problem", code: "a", since: shown(2) },
    ],
    [
      { status: "problem", code: "a" },
      { status: "problem", code: "a", since: shown(2) },
    ],
    [
      { status: "problem", code: "b" },
      { status: "problem", code: "b", since: shown(4) },
    ],
    [unknown, unknown],
    [{ status: "ok" }, { status: "ok", since: shown(6) }],
  ];
  for (const [index, [next, expected]] of steps.entries()) {
    [now, found] = [index, next];
    assert.deepEqual(await part.ask(), expected, String(index));
  }
});

test("(S) a part that does not answer is unknown, and no other look begins until that one has ended", async () => {
  let begun = 0;
  const answers: ((found: Found<Part>) => void)[] = [];
  const signals: AbortSignal[] = [];
  const look = (signal: AbortSignal) => {
    begun += 1;
    signals.push(signal);
    return new Promise<Found<Part>>((resolve) => answers.push(resolve));
  };
  const part = new WatchedPart<Part>(look, unknown, { answerMs: 20, now: () => minute(0) });
  assert.deepEqual([await part.ask(), await part.ask(), await part.ask()], [unknown, unknown, unknown]);
  assert.deepEqual([begun, signals[0]?.aborted], [1, true]);
  answers[0]?.({ status: "ok" }); // Too late: that was how it stood then.
  await new Promise((go) => setImmediate(go));
  const asked = part.ask();
  answers[1]?.({ status: "ok" });
  assert.equal((await asked).status, "ok");
  assert.equal(begun, 2);
  const failing = new WatchedPart<Part>(() => Promise.reject(new Error("no")), unknown, {
    answerMs: 20,
    now: Date.now,
  });
  assert.deepEqual(await failing.ask(), unknown);
});

test("a stop lets a look end that has its answer soon, and no other one begins after it", async () => {
  let looks = 0;
  const look = async (signal: AbortSignal): Promise<Found<Part>> => {
    looks += 1;
    await new Promise((go) => setTimeout(go, 50));
    return { status: signal.aborted ? "problem" : "ok" };
  };
  const part = new WatchedPart<Part>(look, unknown, { answerMs: 60_000, now: Date.now });
  const asked = part.ask();
  await part.stop();
  assert.deepEqual([(await asked).status, await part.ask(), looks], ["ok", unknown, 1]);
});

test("a stop breaks off a look that goes on for longer, and waits until nothing is left of it", async () => {
  const left: string[] = [];
  const look = (signal: AbortSignal) =>
    new Promise<Found<Part>>((_, reject) => {
      signal.addEventListener("abort", () => {
        left.push("closed");
        reject(signal.reason);
      });
    });
  const part = new WatchedPart<Part>(look, unknown, { answerMs: 60_000, now: Date.now });
  const asked = part.ask();
  await part.stop();
  assert.deepEqual([left, await asked], [["closed"], unknown]);
});

test("the log is a problem while entries are lost or nobody can read it, and numbers that nobody sends are none", async (t) => {
  const log = { isClosed: false, dropped: 0 };
  let looks = 0;
  const state = () => {
    looks += 1;
    return { ...log };
  };
  const options = { everyMs: 60_000, answerMs: 1_000, now: () => minute(0) };
  const watched = watchState({ release: "1.2.0", log: { state } }, options);
  t.after(() => watched.stop());
  const well = { status: "ok", release: "1.2.0", log: { status: "ok", dropped: 0 } };
  assert.deepEqual(await watched.ask(), { ...well, numbers: { status: "ok", sending: false } });
  const before = looks;
  const answers = await Promise.all(Array.from({ length: 100 }, () => watched.ask()));
  assert.deepEqual([looks - before, new Set(answers).size], [1, 1]);
  for (const [change, status] of [
    [{ dropped: 3 }, "problem"],
    [{ dropped: 0 }, "ok"],
    [{ isClosed: true }, "problem"],
  ] as const) {
    Object.assign(log, change);
    const { log: part, status: whole } = await watched.ask();
    assert.deepEqual(
      [part.status, whole, part.fix === undefined],
      [status, status, status === "ok"],
      JSON.stringify(change),
    );
  }
  assert.equal((await logLook({ state })(AbortSignal.timeout(1_000))).dropped, 0);
});

test("the looks go out in the middle between two signs of life, also when these come at another time than before", async (t) => {
  const everyMs = 400;
  const begin = performance.now();
  // The first one is 100 ms old. When the pause after the second look is worked out, another one came in between.
  const signs = [begin - 100, begin];
  const times: number[] = [];
  const enough = Promise.withResolvers<void>();
  const state = () => {
    times.push(performance.now());
    if (times.length === 3) {
      enough.resolve();
    }
    return { isClosed: false, dropped: 0 };
  };
  const lastSign = () => signs.shift() ?? begin;
  const looks = watchState({ release: "1.2.0", log: { state } }, { everyMs, answerMs: 1_000, now: Date.now, lastSign });
  t.after(() => looks.stop());
  const alive = setTimeout(() => {}, 5_000); // The looks themselves do not keep the program alive.
  await enough.promise;
  clearTimeout(alive);
  const [, second = 0, third = 0] = times;
  const afterSign = [second - (begin - 100), third - begin].map((time) => time % everyMs);
  assert.ok(
    afterSign.every((time) => time > 190),
    String(afterSign),
  );
});
