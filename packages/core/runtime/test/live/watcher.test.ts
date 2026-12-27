// When a server asks what was saved, and what it tells whom. The database and the time are made up here.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setImmediate } from "node:timers/promises";
import type { ChangesAsked, SavedChange } from "@unpublished/database";
import { makeWatcher } from "../../src/live/live.ts";

const start = Date.UTC(2026, 11, 26, 12);

/** `appears`: when its transaction ends, and so when others can see it. Both in seconds after the start. */
interface Save {
  readonly company: string;
  readonly record: string;
  readonly saved: number;
  readonly appears?: number;
}

function world(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const saves: Save[] = [];
  const asked: ChangesAsked[] = [];
  const failures: unknown[] = [];
  const state: { seconds: number; isAway: boolean; isDeaf?: true; holds?: Promise<void> } = {
    seconds: 0,
    isAway: false,
  };
  const now = () => new Date(start + state.seconds * 1000);
  const changeOf = ({ company, record, saved }: Save): SavedChange => ({
    ...{ workspaceId: company, record, version: 1, collection: "app.col_invoice", kind: "update" },
    ...{ fields: ["app.fld_total"], commit: `${record}-commit`, savedAt: start + saved * 1000 },
  });
  const watcher = makeWatcher({
    async ask(question, signal) {
      asked.push(question);
      const stopped = new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
      stopped.catch(() => {});
      const seen = saves.filter(({ saved, appears = saved }) => appears <= state.seconds && saved <= state.seconds);
      await (state.isDeaf ? state.holds : Promise.race([state.holds, stopped]));
      if (state.isAway) {
        throw new Error("The database is away.");
      }
      const { workspaceIds, since } = question;
      return seen
        .map(changeOf)
        .filter((one) => workspaceIds.includes(one.workspaceId) && one.savedAt >= since.getTime());
    },
    clock: { ready: () => undefined, now },
    onFailure: (error) => failures.push(error),
  });
  t.after(() => watcher.stop());
  /** Lets all go on that waits for nothing but promises. */
  const settle = async () => {
    for (let count = 0; count < 5; count += 1) {
      await setImmediate();
    }
  };
  return {
    ...{ asked, failures, state, watcher, settle },
    save: (...some: readonly Save[]) => saves.push(...some),
    async pass(seconds: number) {
      for (let count = 0; count < seconds; count += 1) {
        state.seconds += 1;
        t.mock.timers.tick(1000);
        await settle();
      }
    },
    async hears(company: string) {
      const heard: string[] = [];
      const stop = await watcher.listen(company, (changes) => {
        if (changes === "missed") {
          heard.push(changes);
          return;
        }
        assert.ok(changes.every(({ workspaceId }) => workspaceId === company));
        heard.push(...changes.map(({ record }) => record));
      });
      return { heard, stop };
    },
  };
}

test("it asks only while somebody listens, and once for all of them", async (t) => {
  const { asked, pass, hears } = world(t);
  await pass(5);
  assert.equal(asked.length, 0);
  const [one, two, other] = [await hears("acme"), await hears("acme"), await hears("birch")];
  asked.length = 0;
  await pass(3);
  assert.deepEqual(
    asked.map(({ workspaceIds }) => workspaceIds),
    Array(3).fill(["acme", "birch"]),
  );
  for (const { stop } of [one, two, other]) {
    stop();
  }
  await pass(1);
  asked.length = 0;
  await pass(5);
  assert.equal(asked.length, 0);
});

test("what the first look found is not told, and a save that was on its way then is", async (t) => {
  const { save, pass, hears } = world(t);
  await pass(100);
  save(
    { company: "acme", record: "before", saved: 99 },
    { company: "acme", record: "on its way", saved: 98, appears: 103 },
  );
  const { heard, stop } = await hears("acme");
  await pass(5);
  assert.deepEqual(heard, ["on its way"]);
  stop();
  save({ company: "acme", record: "in between", saved: 106 });
  await pass(3);
  const again = await hears("acme");
  save({ company: "acme", record: "after", saved: 109 });
  await pass(100);
  assert.deepEqual([heard, again.heard], [["on its way"], ["after"]]);
});

test("a save that takes 5 seconds and one that takes 60 are told once", async (t) => {
  const { save, pass, hears } = world(t);
  const { heard } = await hears("acme");
  save(
    { company: "acme", record: "slow", saved: 20, appears: 25 },
    { company: "acme", record: "very slow", saved: 20, appears: 80 },
  );
  await pass(26);
  assert.deepEqual(heard, ["slow"]);
  await pass(74);
  assert.deepEqual(heard, ["slow", "very slow"]);
  await pass(200);
  assert.deepEqual(heard, ["slow", "very slow"]);
});

test("after 40 seconds without the database, all is told once, also a save that began long before", async (t) => {
  const { state, save, pass, hears, failures } = world(t);
  const { heard } = await hears("acme");
  await pass(99);
  save(
    { company: "acme", record: "began before", saved: 30, appears: 120 },
    { company: "acme", record: "at its beginning", saved: 101 },
  );
  state.isAway = true;
  await pass(40);
  assert.equal(failures.length, 40);
  state.isAway = false;
  await pass(200);
  assert.deepEqual(heard.toSorted(), ["at its beginning", "began before"]);
});

test("after 12 seconds without the database, all is told by the first look that succeeds", async (t) => {
  const { state, save, pass, hears } = world(t);
  const { heard } = await hears("acme");
  await pass(16); // The long look was one second ago, so the next one is not near.
  save({ company: "acme", record: "at its beginning", saved: 17 });
  state.isAway = true;
  await pass(12);
  state.isAway = false;
  await pass(1);
  assert.deepEqual(heard, ["at its beginning"]);
});

test("a slow look never runs beside the next one, and whoever stops meanwhile hears nothing more", async (t) => {
  const { state, save, asked, pass, settle, hears } = world(t);
  const [stays, leaves] = [await hears("acme"), await hears("acme")];
  await pass(1);
  save({ company: "acme", record: "late", saved: 2 });
  const { promise, resolve } = Promise.withResolvers<void>();
  state.holds = promise;
  asked.length = 0;
  await pass(5);
  assert.equal(asked.length, 1);
  leaves.stop();
  resolve();
  await settle();
  assert.deepEqual([stays.heard, leaves.heard], [["late"], []]);
});

test("a look that takes longer than 5 seconds is given up, and whoever listens has to read again", async (t) => {
  const { state, save, pass, hears, failures } = world(t);
  const { heard } = await hears("acme");
  state.holds = new Promise(() => {});
  await pass(6);
  assert.deepEqual([heard, failures], [["missed"], []]);
  delete state.holds;
  save({ company: "acme", record: "after", saved: 7 });
  await pass(8); // The next look had begun, and is given up too.
  assert.deepEqual(heard, ["missed", "missed", "after"]);
});

test("a listener that throws, or never ends, stops nobody else", async (t) => {
  const { save, pass, hears, watcher, failures } = world(t);
  const broken = new Error("broken");
  await watcher.listen("acme", () => {
    throw broken;
  });
  await watcher.listen("acme", () => Promise.reject(broken));
  await watcher.listen("acme", () => new Promise(() => {}));
  const { heard } = await hears("acme");
  save({ company: "acme", record: "one", saved: 1 }, { company: "acme", record: "two", saved: 2 });
  await pass(3);
  assert.deepEqual([heard, failures], [["one", "two"], Array(4).fill(broken)]);
});

test("new listeners do not hold up the others", async (t) => {
  const { state, save, pass, settle, hears } = world(t);
  const { heard } = await hears("acme");
  save({ company: "acme", record: "one", saved: 1 });
  let count = 0;
  const { promise, resolve } = Promise.withResolvers<void>();
  state.holds = promise;
  const waiting = Array.from({ length: 50 }, () => hears(`company ${count++}`));
  await settle();
  resolve();
  await Promise.all(waiting);
  await pass(2);
  assert.deepEqual(heard, ["one"]);
});

test("if the first look fails, whoever wants to listen hears it, and the next one can", async (t) => {
  const { state, hears } = world(t);
  state.isAway = true;
  await assert.rejects(hears("acme"), /away/);
  state.isAway = false;
  assert.deepEqual((await hears("acme")).heard, []);
});

test("a stop waits for the look that runs, and nobody can listen after it", async (t) => {
  const { state, watcher, pass, hears, settle } = world(t);
  state.isDeaf = true; // The database goes on for a moment, although nobody waits.
  await hears("acme");
  const { promise, resolve } = Promise.withResolvers<void>();
  state.holds = promise;
  await pass(1);
  let isOver = false;
  const stopped = watcher.stop().then(() => {
    isOver = true;
  });
  await settle();
  assert.equal(isOver, false);
  resolve();
  await stopped;
  await assert.rejects(hears("acme"), { name: "AbortError" });
});
