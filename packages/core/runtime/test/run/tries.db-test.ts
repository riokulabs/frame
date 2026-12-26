// The tries of an action on a real server (RFC 23 rules 9, 10 and 26 to 28). A store in memory only plays that two actions
// block each other. `actions` may not open a database, so this stands where all of it comes together.
import assert from "node:assert/strict";
import { mock, type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import type { ActionAnswer } from "@unpublished/actions";
import { appWith, type Code, engine, type More, uuid, workspaceId } from "./support/notes-app.ts";

const nothing = { notes: [], commits: [] };
const codeOf = (answer: ActionAnswer) => ("code" in answer ? answer.code : "ok");

const [first, second] = [uuid("1"), uuid("2")];
/** Two actions that lock the same two notes in opposite order, and then each make one. They wait until both hold one. */
function blocking(): Record<string, Code> {
  const both = Promise.withResolvers<void>();
  let holding = 0;
  const take =
    (code: string, own: string, other: string): Code =>
    async ({ data }, id) => {
      await data.note.get(own, { lock: true });
      holding += 1;
      if (holding === 2) {
        both.resolve();
      }
      await both.promise;
      await data.note.get(other, { lock: true });
      await data.note.create({ id, code });
    };
  return {
    "note.left": take("of left", first, second),
    "note.right": take("of right", second, first),
    "note.prepare": async ({ data }) => {
      await data.note.create({ id: first, code: "first" });
      await data.note.create({ id: second, code: "second" });
    },
  };
}
async function blockEachOther(t: TestContext, more?: More) {
  const { run, tries, reports, attempts, saved } = await appWith(t, blocking(), more);
  assert.equal(codeOf(await run("note.prepare")), "ok");
  const answers = (await Promise.all([run("note.left"), run("note.right")])).map(codeOf);
  const { notes, commits } = await saved();
  const [left = [], right = []] = tries;
  // One for the two notes, one for each, and a second one for the one that the server chose.
  assert.equal(attempts(), 4, "They did not block each other exactly once.");
  const isMade = ({ id }: { id?: unknown }) => id !== first && id !== second;
  return {
    ...{ answers, left, right, reports },
    notes: notes.filter(isMade),
    commits: commits.filter(({ action }) => action !== "note.prepare"),
  };
}

test.afterEach(() => mock.restoreAll());

test(`${engine}: of two actions that block each other, both are saved, with one time and the same IDs in each try (rules 26 and 27)`, async (t) => {
  const { answers, left, right, notes, commits, reports } = await blockEachOther(t);
  assert.deepEqual([answers, reports], [["ok", "ok"], []]);
  assert.deepEqual([left.length, right.length].toSorted(), [1, 2]);
  for (const tries of [left, right]) {
    assert.deepEqual(tries.at(-1), tries[0]);
  }
  assert.deepEqual(notes, [
    { id: left[0]?.id, code: "of left", created_at: left[0]?.now },
    { id: right[0]?.id, code: "of right", created_at: right[0]?.now },
  ]);
  assert.deepEqual(commits, [
    { action: "note.left", at: left[0]?.now },
    { action: "note.right", at: right[0]?.now },
  ]);
});

test(`${engine}: (S) a role that ends between two tries no longer counts, and the first try left nothing (rule 28)`, async (t) => {
  const { answers, left, right, notes, commits } = await blockEachOther(t, { isLeaving: true });
  assert.deepEqual(answers.toSorted(), ["access.denied", "ok"]);
  assert.deepEqual([left.length, right.length], [1, 1], "Its code ran again, without a role.");
  const isLeft = answers[0] === "ok";
  assert.deepEqual(
    notes.map(({ code }) => code),
    [isLeft ? "of left" : "of right"],
  );
  assert.deepEqual(
    commits.map(({ action }) => action),
    [isLeft ? "note.left" : "note.right"],
  );
});

const makes =
  (code: string): Code =>
  ({ data }, id) =>
    data.note.create({ id, code });

test(`${engine}: an action that is blocked each time gives system.busy, and nothing is saved (rule 26)`, async (t) => {
  const { run, tries, saved } = await appWith(t, { "note.one": makes("one") }, { collisions: 4 });
  assert.equal(codeOf(await run("note.one")), "system.busy");
  assert.equal(tries[0]?.length, 4);
  assert.deepEqual(await saved(), nothing);
});

test(`${engine}: an action is saved, also in its second try, when nobody waits for its answer any more (rule 9)`, async (t) => {
  const { run, tries, ended, saved } = await appWith(t, { "note.one": makes("one") }, { collisions: 1 });
  run("note.one").catch(() => {});
  await ended;
  const [one, again] = tries[0] ?? [];
  assert.deepEqual(again, one);
  const { notes, commits } = await saved();
  assert.deepEqual([notes.map(({ id }) => id), commits.length], [[one?.id], 1]);
});

// Without a limit, code that nobody stops would let the run hang, and not fail.
test(`${engine}: (S) a write that still runs when the time is over is undone (rule 10)`, {
  timeout: 30_000,
}, async (t) => {
  const over = new AbortController();
  const [holds, goesOn, waits] = [0, 1, 2].map(() => Promise.withResolvers<void>());
  assert.ok(holds && goesOn && waits);
  let count = 0;
  const { run, tries, database, saved } = await appWith(
    t,
    {
      "note.late": async ({ data }, id) => {
        count += 1;
        await data.note.create({ id, code: "late" });
        if (count === 2) {
          // The other transaction has this code and is still open, so the server lets this one wait.
          const writing = data.note.create({ code: "held" });
          waits.resolve();
          await writing;
        }
      },
    },
    { collisions: 1 },
  );
  const stop = new Error("The other one takes its note back.");
  const other = database.transaction(workspaceId, async ({ build, run: send }) => {
    const now = engine === "postgres" ? "2026-12-23T10:00:00Z" : "2026-12-23 10:00:00";
    await send(
      build.insertInto("note").values({
        ...{ workspace_id: workspaceId, id: first, code: "held", version: 1, edit_version: 1 },
        ...{ created_at: now, updated_at: now },
      }),
    );
    holds.resolve();
    await goesOn.promise;
    throw stop;
  });
  other.catch(() => {});
  await Promise.race([holds.promise, other]);
  mock.method(AbortSignal, "timeout", () => over.signal, { times: 1 });
  const answer = run("note.late");
  await waits.promise;
  await pause(250); // Until the statement has reached the server.
  over.abort(new DOMException("The operation was aborted due to timeout", "TimeoutError"));
  goesOn.resolve();
  await assert.rejects(other, stop);
  assert.equal(codeOf(await answer), "action.too_slow");
  assert.equal(tries[0]?.length, 2);
  assert.deepEqual(await saved(), nothing);
});

/** One action has the room and is not saved yet, and another one waits for it. Gives a way to let the first one end. */
async function booking(t: TestContext, second: Code) {
  const [has, goesOn, over] = [Promise.withResolvers<void>(), Promise.withResolvers<void>(), new AbortController()];
  const book: Code = ({ data }) => data.stay.create({ room: first });
  const beforeSaving = (count: number) => {
    if (count !== 2) {
      return undefined;
    }
    has.resolve();
    return goesOn.promise;
  };
  const prepare: Code = ({ data }) => data.note.create({ id: first, code: "room" });
  const { run, saved, database, reports } = await appWith(
    t,
    { "note.prepare": prepare, "note.book": book, "note.also": second },
    { beforeSaving },
  );
  assert.equal(codeOf(await run("note.prepare")), "ok");
  const one = run("note.book");
  await has.promise;
  mock.method(AbortSignal, "timeout", () => over.signal, { times: 1 });
  const other = run("note.also");
  const taken = () =>
    database.read(workspaceId, async ({ build, rows }) => {
      const all = build.selectFrom("sys_taken").select("record").where("workspace_id", "=", workspaceId);
      return (await rows(all, { record: "id" })).length;
    });
  const end = () => over.abort(new DOMException("The operation was aborted due to timeout", "TimeoutError"));
  return { one, other, end, goOn: goesOn.resolve, saved, taken, reports };
}

test(`${engine}: (S) whoever waits for a room that somebody else is just taking hears system.busy, and nothing is saved`, async (t) => {
  const came = Promise.withResolvers<void>();
  const { one, other, end, goOn, saved, taken, reports } = await booking(t, async ({ data }) => {
    await data.note.create({ code: "with it" });
    await data.stay.create({ room: first });
    came.resolve();
  });
  await came.promise;
  await pause(250); // Until it waits for the room.
  end();
  assert.equal(codeOf(await other), "system.busy");
  goOn();
  assert.equal(codeOf(await one), "ok");
  assert.deepEqual([(await saved()).notes.map(({ code }) => code), await taken(), reports], [["room"], 1, []]);
});

test(`${engine}: whoever is slow by itself, beside a room that is just being taken, hears action.too_slow`, async (t) => {
  const came = Promise.withResolvers<void>();
  const { one, other, end, goOn } = await booking(t, async () => {
    came.resolve();
    await new Promise(() => {});
  });
  await came.promise;
  end();
  assert.equal(codeOf(await other), "action.too_slow");
  goOn();
  assert.equal(codeOf(await one), "ok");
});
