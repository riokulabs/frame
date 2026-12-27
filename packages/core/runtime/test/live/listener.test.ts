// What one page gets and when, with a made-up time. Whether somebody may hear of a change is decided elsewhere.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setImmediate } from "node:timers/promises";
import type { SavedChange } from "@unpublished/database";
import { streamFor } from "../../src/live/listener.ts";
import type { Heard, MayHear } from "../../src/live/live.ts";

const ready = 'event: ready\ndata: {"gone":false}\n\n';
const changed = (...records: readonly string[]) =>
  records.map((id) => `event: change\ndata: {"id":"${id}","version":7}\n\n`).join("");
const life = ":\n\n";
const changeOf = (record: string): SavedChange => ({
  ...{ workspaceId: "acme", collection: "app.col_invoice", record, version: 1, kind: "update" },
  ...{ fields: [], commit: "", savedAt: 0 },
});

interface State {
  says: MayHear["says"];
  /** A second one with each: when it came. */
  readonly pieces: (readonly [text: string, second: number])[];
  readonly asked: string[][];
  readonly ends: Set<() => void>;
  isOver: boolean;
  isWatched: boolean;
  reads: boolean;
}

/** `random` is 0, so the stream ends after 10 minutes. */
/** `list`: what this listener can find now. Absent: nobody can say it, and each change is heard. */
interface World {
  fault?: Error;
  holds?: Promise<void>;
  isOver?: true;
  list?: readonly string[] | undefined;
}
async function page(t: TestContext, world: World = {}) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const state: State = {
    ...{ says: "yes", pieces: [], asked: [], ends: new Set() },
    ...{ isOver: false, isWatched: false, reads: true },
  };
  let seconds = 0;
  let tell: Heard = () => {};
  const failures: unknown[] = [];
  const reader = streamFor({
    async watch(heard) {
      tell = heard;
      state.isWatched = true;
      return () => {
        state.isWatched = false;
      };
    },
    async ask(changes, known) {
      state.asked.push(changes.map(({ record }) => record));
      await world.holds;
      if (world.fault) {
        throw world.fault;
      }
      const { list } = world;
      const all = [...new Set(changes.map(({ record }) => record))];
      const heard = all.filter((id) => list?.includes(id) ?? true).map((id) => ({ id, version: 7 }));
      const found = known === "all" ? list : list?.filter((id) => known.includes(id) || all.includes(id));
      return state.says === "yes" ? { says: "yes", heard, ...(found && { found }) } : { says: state.says };
    },
    inLine: (work) => work(),
    random: () => 0,
    failed: (error) => failures.push(error),
    isOver: () => world.isOver === true,
    began(end) {
      state.ends.add(end);
      return () => state.ends.delete(end);
    },
  }).getReader();
  const settle = async () => {
    for (let count = 0; count < 4; count += 1) {
      await setImmediate();
    }
  };
  const read = async (): Promise<void> => {
    while (state.reads) {
      const { done, value } = await reader.read();
      if (done) {
        state.isOver = true;
        return;
      }
      state.pieces.push([Buffer.from(value).toString(), seconds]);
    }
  };
  void read();
  await settle();
  return {
    ...{ state, world, failures, reader, settle, read },
    async save(...records: readonly string[]) {
      tell(records.map(changeOf));
      await settle();
    },
    async miss() {
      tell("missed");
      await settle();
    },
    async pass(count: number) {
      for (let one = 0; one < count; one += 1) {
        seconds += 1;
        t.mock.timers.tick(1000);
        await settle();
      }
    },
    /** Without signs of life. */
    texts: () => state.pieces.map(([text]) => text).filter((text) => text !== life),
  };
}

test("it begins with when to come back and with ready, and each change is a message", async (t) => {
  const { state, save, texts } = await page(t);
  assert.deepEqual(texts(), [`retry: 1000\n\n${ready}`]);
  await save("a", "b");
  await save("c");
  assert.deepEqual(texts().slice(1), [changed("a", "b"), changed("c")]);
  assert.equal(state.isOver, false);
});

test("a sign of life comes every 15 seconds from the beginning, whatever else is sent or asked", async (t) => {
  const { state, world, save, pass } = await page(t);
  await pass(10);
  await save("a");
  const { promise, resolve } = Promise.withResolvers<void>();
  world.holds = promise;
  await save("b");
  await pass(35);
  resolve();
  await pass(1);
  const signs = state.pieces.filter(([text]) => text === life).map(([, second]) => second);
  assert.deepEqual(signs, [15, 30, 45]);
});

test("more than 100 messages at once are one ready, at most one in 10 seconds", async (t) => {
  const { save, miss, pass, texts } = await page(t);
  const many = (letter: string) => Array.from({ length: 101 }, (_, at) => `${letter}${at}`);
  await save(...many("a"));
  await pass(9);
  await save("late");
  assert.equal(texts().length, 1);
  await pass(1);
  assert.deepEqual(texts().slice(1), [ready]);
  await save("one");
  assert.deepEqual(texts().slice(2), [changed("one")]);
  await pass(10);
  await miss();
  assert.deepEqual(texts().slice(3), [ready]);
});

test("(S) after a no, nothing is sent for these changes, also if the right is back, and the end does not tell when", async (t) => {
  const { state, save, pass, texts } = await page(t);
  await pass(20);
  state.says = "no";
  await save("secret");
  await pass(10);
  state.says = "yes";
  await pass(40);
  await save("after");
  assert.deepEqual([texts().slice(1), state.isOver], [[changed("after")], false]);
  state.says = "no";
  await pass(20);
  await save("secret");
  await pass(29);
  assert.equal(state.isOver, false);
  await pass(1); // The second look at a fixed time, two minutes after the beginning.
  assert.deepEqual([state.isOver, state.isWatched], [true, false]);
});

test("what nobody could answer is kept and asked again, and a right that is lost meanwhile counts", async (t) => {
  const { state, save, pass, texts } = await page(t);
  state.says = "unknown";
  await save("a");
  state.says = "yes";
  await pass(1);
  assert.deepEqual(texts().slice(1), [changed("a")]);
  state.says = "unknown";
  await save("b");
  state.says = "no";
  await pass(1);
  state.says = "yes";
  await pass(5);
  assert.deepEqual(texts().slice(1), [changed("a")]);
});

test("if nobody can look at the listener at two fixed times in a row, the stream ends", async (t) => {
  const { state, pass } = await page(t);
  state.says = "unknown";
  await pass(60);
  state.says = "yes";
  await pass(60);
  state.says = "unknown";
  await pass(119);
  assert.equal(state.isOver, false);
  await pass(1);
  assert.equal(state.isOver, true);
});

test("every stream ends after 10 to 15 minutes, and a fault of the server ends one at once", async (t) => {
  const { state, pass } = await page(t);
  await pass(599);
  assert.equal(state.isOver, false);
  await pass(1);
  assert.deepEqual([state.isOver, state.isWatched], [true, false]);
  t.mock.timers.reset();
  const other = await page(t);
  other.world.fault = new Error("broken");
  await other.save("a");
  assert.deepEqual([other.state.isOver, other.failures], [true, [other.world.fault]]);
});

test("while the browser takes nothing, nothing is asked, and after 60 seconds the stream ends", async (t) => {
  const { state, save, pass, read } = await page(t);
  state.reads = false;
  await save("a"); // This one is taken, and then nobody reads any more.
  await save("b");
  const { length } = state.asked;
  await save("c", "c");
  await pass(30);
  assert.equal(state.asked.length, length);
  state.reads = true;
  void read();
  await pass(1);
  assert.deepEqual(state.pieces.at(-1)?.[0], changed("b", "c"));
  state.reads = false;
  await save("d");
  await save("e");
  await pass(60);
  assert.equal(state.isWatched, false);
});

test("whoever goes away leaves nothing behind, and an answer that nobody reads begins nothing", async (t) => {
  const { state, reader, save, pass } = await page(t);
  await reader.cancel();
  const { length } = state.asked;
  await save("a");
  await pass(700);
  assert.deepEqual([state.isWatched, state.asked.length], [false, length]);
  const unread = streamFor({
    watch: () => assert.fail("Nobody listens."),
    ask: () => assert.fail("Nobody asks."),
    ...{ inLine: (work) => work(), random: () => 0, failed: () => assert.fail(), isOver: () => false },
    began: () => assert.fail("Nobody listens."),
  });
  await unread.cancel();
});

test("a page whose question is too slow is not asked about again, and ends at its next fixed time", async (t) => {
  const { state, save, pass } = await page(t);
  await pass(30);
  state.says = "slow";
  await save("a");
  state.says = "yes";
  const { length } = state.asked;
  await save("b");
  await pass(29);
  assert.deepEqual([state.asked.length, state.isOver], [length, false]);
  await pass(1);
  assert.deepEqual([state.asked.length, state.isOver], [length, true]);
});

test("a page that takes a sign of life and the change behind it, both at once, goes on", async (t) => {
  const { state, world, save, pass, settle, read, texts } = await page(t);
  const { promise, resolve } = Promise.withResolvers<void>();
  world.holds = promise;
  await save("a");
  await pass(14);
  state.reads = false;
  await pass(1);
  resolve();
  await settle();
  state.reads = true;
  void read();
  await pass(120);
  assert.deepEqual([texts().slice(1), state.isOver], [[changed("a")], false]);
});

test("what changes while it is asked about something else is told after it", async (t) => {
  const { world, save, settle, texts } = await page(t);
  const { promise, resolve } = Promise.withResolvers<void>();
  world.holds = promise;
  await save("a");
  await save("b");
  resolve();
  await settle();
  assert.deepEqual(texts().slice(1), [changed("a"), changed("b")]);
});

test("when the server takes nothing new any more, a page ends whole, and nothing is asked or told after it", async (t) => {
  const { state, save, pass, texts } = await page(t);
  await save("a");
  const { length } = state.asked;
  const [end = assert.fail()] = state.ends;
  end();
  end();
  await save("b");
  await pass(60);
  assert.deepEqual([state.isOver, state.isWatched, state.ends.size, state.asked.length], [true, false, 0, length]);
  assert.deepEqual(texts().slice(1), [changed("a")]);
});

test("a page that comes after that hears when to come back, and ends", async (t) => {
  const { state } = await page(t, { isOver: true });
  assert.deepEqual([state.pieces.map(([text]) => text), state.isOver], [["retry: 1000\n\n"], true]);
  assert.deepEqual([state.isWatched, state.ends.size], [false, 0]);
});

const idOf = (count: number) => `019b0000-0000-7000-8000-${String(count).padStart(12, "0")}`;
const [one, other, third, fourth] = [idOf(1), idOf(2), idOf(3), idOf(4)];
const readyWithGone = 'event: ready\ndata: {"gone":true}\n\n';
const gone = (...ids: readonly string[]) => ids.map((id) => `event: gone\ndata: {"id":"${id}"}\n\n`).join("");

test("(S) S-108.6 whoever had a record hears at the next full minute that it is gone, and whoever never had it gets no byte more", async (t) => {
  const had = await page(t, { list: [one, other] });
  assert.deepEqual(had.texts(), [`retry: 1000\n\n${readyWithGone}`]);
  // A new one is remembered as well.
  had.world.list = [one, other, third];
  await had.save(third);
  await had.pass(20);
  // It does not matter why: deleted, moved elsewhere or hidden. The change of one that the listener cannot find is not told.
  had.world.list = [one];
  await had.save(other, third, fourth);
  await had.pass(39);
  assert.deepEqual(had.texts().slice(1), [changed(third)]);
  await had.pass(61);
  assert.deepEqual(had.texts().slice(2), [gone(other, third)], "once");
  // It is there again within the minute.
  had.world.list = [];
  await had.pass(30);
  had.world.list = [one];
  await had.pass(60);
  assert.equal(had.texts().length, 3);
});

test("(S) S-108.6 of a record that somebody lost the right to, they do not learn when it changes", async (t) => {
  const secondsWith = async (isChanged: boolean) => {
    const { world, save, pass, state } = await page(t, { list: [one] });
    await pass(5);
    world.list = [];
    await pass(5);
    if (isChanged) {
      await save(one);
    }
    await pass(70);
    t.mock.timers.reset();
    return state.pieces;
  };
  const [changedMeanwhile, not] = [await secondsWith(true), await secondsWith(false)];
  assert.deepEqual(changedMeanwhile, not);
  assert.deepEqual(
    changedMeanwhile.filter(([text]) => text === gone(one)).map(([, second]) => second),
    [60],
  );
});

test("S-108.6 a record that is saved while the full minute is asked about is told as changed, and never as gone", async (t) => {
  const { world, save, pass, texts, settle } = await page(t, { list: [one, other] });
  await pass(59);
  const { promise, resolve } = Promise.withResolvers<void>();
  world.holds = promise; // Both are asked in one look, the change first.
  world.list = [one, third];
  await save(third);
  await pass(1);
  resolve();
  await settle();
  assert.deepEqual(texts().slice(1), [changed(third), gone(other)]);
  world.list = [one];
  await pass(60);
  assert.deepEqual(texts().slice(3), [gone(third)], "it is remembered all the same");
});

test("S-108.6 after a look that was missed, the page also hears of what it has read since then", async (t) => {
  const { world, miss, pass, texts } = await page(t, { list: [one] });
  await pass(20);
  world.list = [one, other];
  await miss();
  assert.deepEqual(texts().slice(1), [readyWithGone]);
  world.list = [one];
  await pass(40);
  assert.deepEqual(texts().slice(2), [gone(other)]);
});

test("with more than 1,000 records it says that it tells of none, and so does the next stream if there are more later", async (t) => {
  const { texts } = await page(t, {});
  assert.deepEqual(texts(), [`retry: 1000\n\n${ready}`]);
  t.mock.timers.reset();
  const all = Array.from({ length: 1000 }, (_, count) => idOf(count + 10));
  const { world, state, save, pass } = await page(t, { list: all });
  world.list = [...all, one];
  await save(one);
  assert.equal(state.isOver, false);
  await pass(60);
  assert.equal(state.isOver, true);
});
