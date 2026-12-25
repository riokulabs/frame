import assert from "node:assert/strict";
import { test } from "node:test";
import type { DirectoryRow } from "@unpublished/database";
import { type By, type FinderOptions, makeFinder, WorkspaceError } from "../src/find.ts";

const acme: DirectoryRow = {
  ...{ id: "0193a1c0-0000-7000-8000-0000000000a1", name: "acme", state: "active", epoch: 1 },
};
const hospital: DirectoryRow = {
  ...{ id: "0193a1c0-0000-7000-8000-0000000000b2", name: "hospital", state: "active", epoch: 4 },
  database: "ws_0193a1c0000070008000000000000b2",
};
const begun: DirectoryRow = {
  ...{ id: "0193a1c0-0000-7000-8000-0000000000c3", name: "begun", state: "provisioning", epoch: 1 },
};
const elsewhere: DirectoryRow = {
  ...{ id: "0193a1c0-0000-7000-8000-0000000000d4", name: "elsewhere", state: "active", epoch: 1, placement: "eu-2" },
};
const found = { id: acme.id, name: "acme", isolated: false, state: "active" };
const nobody = "0193a1c0-0000-7000-8000-0000000000ff";

/** A directory with a clock. `asked` has each question, and `seconds` moves the time on. */
function setUp(workspaces: FinderOptions["workspaces"] = "many") {
  const rows = new Set([acme, hospital, begun, elsewhere]);
  const asked: string[] = [];
  const state = { time: 1_000_000, isAway: false };
  const finder = makeFinder({
    workspaces,
    now: () => state.time,
    directory: {
      home: "control",
      async find(by) {
        const [[column, wanted] = assert.fail()] = Object.entries(by);
        asked.push(wanted);
        if (state.isAway) {
          throw new Error("connect ECONNREFUSED 10.0.0.7 as helpdesk");
        }
        return [...rows].find((row) => row[column as "id" | "name"] === wanted);
      },
    },
  });
  const seconds = (count: number) => {
    state.time += count * 1000;
  };
  return { ...finder, rows, asked, state, seconds };
}
/** Lets a question in the background end. */
const settle = () => new Promise((resolve) => setImmediate(resolve));
const isUnavailable = (error: unknown) =>
  error instanceof WorkspaceError &&
  error.code === "workspace.unavailable" &&
  error.message === "This workspace cannot be used right now. Try again later.";

test("RFC 35 rule 11: a workspace is found by its ID and by its name", async () => {
  const { find, placeOf } = setUp();
  assert.deepEqual(await find({ name: "acme" }), found);
  assert.deepEqual(await find({ id: acme.id }), found);
  assert.deepEqual(await find({ name: "hospital" }), { ...found, id: hospital.id, name: "hospital", isolated: true });
  assert.deepEqual(await placeOf(acme.id, false), { epoch: 1 });
  assert.deepEqual(await placeOf(hospital.id, false), {
    epoch: 4,
    isolated: { database: "ws_0193a1c0000070008000000000000b2", home: "control" },
  });
});

test("RFC 35 rules 8 and 11: unknown, not active and none named give the same answer", async () => {
  const { find, placeOf, rows } = setUp();
  rows.add({ ...acme, id: nobody, name: "default" });
  const all: By[] = [
    "only",
    { name: "nobody" },
    { name: "begun" },
    { id: nobody.replace("7000", "7001") },
    { id: begun.id },
  ];
  for (const by of all) {
    assert.equal(await find(by), undefined, JSON.stringify(by));
  }
  assert.equal(await placeOf(begun.id, false), undefined);
  assert.equal(await placeOf(begun.id, true), undefined);
});

test("(S) a workspace on another server is not reachable, also one that moved while the app runs, and the one beside it goes on", async () => {
  const { find, placeOf, rows, seconds } = setUp();
  for (const ask of [
    () => find({ name: "elsewhere" }),
    () => find({ id: elsewhere.id }),
    () => placeOf(elsewhere.id, true),
  ]) {
    await assert.rejects(ask, isUnavailable);
  }
  assert.deepEqual([await find({ name: "acme" }), await placeOf(hospital.id, false)].map(Boolean), [true, true]);
  // The main server too is only named by an empty value.
  for (const placement of ["eu-2", "main"]) {
    rows.delete(acme);
    const moved = { ...acme, placement };
    rows.add(moved);
    seconds(60);
    await assert.rejects(find({ id: acme.id }), isUnavailable, placement);
    rows.delete(moved);
    rows.add(acme);
    seconds(60);
    assert.deepEqual(await find({ id: acme.id }), found);
  }
});

test("RFC 35 rule 4: what no workspace can be called is not found, and the directory is not asked", async () => {
  const { find, placeOf, asked } = setUp();
  const names = ["__proto__", "constructor.", "", "Acme", "acme ", "acme\n", "1acme", "a".repeat(64), ["acme"], null];
  for (const name of names) {
    assert.equal(await find({ name: name as string }), undefined, JSON.stringify(name));
  }
  const ofVersion4 = acme.id.replace("-7", "-4");
  for (const id of ["__proto__", "", acme.id.toUpperCase(), ofVersion4, [acme.id]]) {
    assert.equal(await find({ id: id as string }), undefined, JSON.stringify(id));
    assert.equal(await placeOf(id as string, true), undefined, JSON.stringify(id));
  }
  assert.deepEqual(asked, []);
  // These have the form of a name.
  assert.equal(await find({ name: "constructor" }), undefined);
  assert.equal(await find({ name: "a".repeat(63) }), undefined);
  assert.equal(asked.length, 2);
});

test("RFC 35 rule 7: an app with one workspace has the one called default", async () => {
  const { find, rows } = setUp("one");
  rows.add({ ...acme, id: nobody, name: "default" });
  assert.deepEqual(await find("only"), { ...found, id: nobody, name: "default" });
});

test("RFC 35 rule 12: what was found counts for 15 seconds, then it is asked for in the background, and after 60 first", async () => {
  const { find, placeOf, asked, rows, seconds } = setUp();
  await find({ name: "acme" });
  rows.delete(acme);
  rows.add({ ...acme, epoch: 2 });
  seconds(14);
  // By its ID too, because the row was there.
  assert.deepEqual(await placeOf(acme.id, false), { epoch: 1 });
  assert.deepEqual(asked, ["acme"]);
  seconds(2);
  assert.deepEqual(await placeOf(acme.id, false), { epoch: 1 });
  assert.deepEqual(asked, ["acme", acme.id]);
  await settle();
  assert.deepEqual(await placeOf(acme.id, false), { epoch: 2 });
  assert.equal(asked.length, 2);
  seconds(61);
  rows.clear();
  assert.equal(await placeOf(acme.id, false), undefined);
});

test("RFC 35 rule 12: an answer in the background that it is gone, or no longer active, counts from the next question", async () => {
  for (const next of [undefined, { ...acme, state: "provisioning" } as const]) {
    const { find, placeOf, rows, seconds } = setUp();
    await find({ name: "acme" });
    rows.delete(acme);
    if (next !== undefined) {
      rows.add(next);
    }
    seconds(20);
    assert.deepEqual(await find({ name: "acme" }), found);
    await settle();
    assert.equal(await find({ name: "acme" }), undefined);
    assert.equal(await placeOf(acme.id, false), undefined);
  }
});

test("RFC 35 rule 12: at exactly 15, 60 and 5 seconds, the directory is asked", async () => {
  const { find, asked, rows, seconds } = setUp();
  await find({ name: "acme" });
  seconds(15);
  assert.deepEqual(await find({ name: "acme" }), found);
  assert.equal(asked.length, 2);
  await settle();
  rows.delete(acme);
  seconds(60);
  assert.equal(await find({ name: "acme" }), undefined);
  rows.add(acme);
  seconds(5);
  assert.deepEqual(await find({ name: "acme" }), found);
});

test("RFC 35 rule 13: with the directory away, what is younger than 60 seconds counts, and nothing else", async () => {
  const { find, placeOf, state, seconds } = setUp();
  await find({ name: "acme" });
  state.isAway = true;
  for (const pause of [14, 2, 43]) {
    seconds(pause);
    assert.deepEqual(await find({ name: "acme" }), found);
    await settle();
  }
  await assert.rejects(find({ name: "hospital" }), isUnavailable);
  seconds(2);
  await assert.rejects(find({ name: "acme" }), isUnavailable);
  await assert.rejects(placeOf(acme.id, false), isUnavailable);
  state.isAway = false;
  assert.deepEqual(await find({ name: "acme" }), found);
  // That it was away is not kept as "not found".
  assert.equal((await find({ name: "hospital" }))?.id, hospital.id);
});

test("RFC 35 rule 13: asked afresh, nothing that was kept counts", async () => {
  const { find, placeOf, rows, state, seconds } = setUp();
  await find({ name: "acme" });
  seconds(10);
  state.isAway = true;
  await assert.rejects(placeOf(acme.id, true), isUnavailable);
  assert.deepEqual(await placeOf(acme.id, false), { epoch: 1 });
  state.isAway = false;
  rows.delete(acme);
  assert.equal(await placeOf(acme.id, true), undefined);
  // What was learned that way counts for the name as well.
  assert.equal(await find({ name: "acme" }), undefined);
});

test("RFC 35 rule 12: a name that was not found is kept for 5 seconds", async () => {
  const { find, asked, rows, seconds } = setUp();
  await find({ name: "later" });
  rows.add({ ...acme, id: nobody, name: "later" });
  seconds(4);
  assert.equal(await find({ name: "later" }), undefined);
  assert.equal(asked.length, 1);
  seconds(2);
  assert.deepEqual(await find({ name: "later" }), { ...found, id: nobody, name: "later" });
});

test("RFC 35 rule 12: of 10,001 wrong names the oldest is forgotten, and no workspace", async () => {
  const { find, asked } = setUp();
  await find({ name: "acme" });
  for (let number = 0; number <= 10_000; number += 1) {
    await find({ name: `wrong-${number}` });
  }
  asked.length = 0;
  for (const name of ["wrong-1", "wrong-10000", "acme"]) {
    await find({ name });
  }
  assert.deepEqual(asked, []);
  await find({ name: "wrong-0" });
  assert.deepEqual(asked, ["wrong-0"]);
});

test("many who look for the same workspace at once ask once", async () => {
  const { find, asked } = setUp();
  const answers = await Promise.all(Array.from({ length: 50 }, () => find({ name: "acme" })));
  assert.deepEqual(new Set(answers.map((answer) => answer?.id)), new Set([acme.id]));
  assert.deepEqual(asked, ["acme"]);
});

test("RFC 35 rule 13: one asked afresh does not wait for an older question, whose late answer does not replace its own", async () => {
  const answers: ((row: DirectoryRow | undefined) => void)[] = [];
  const { placeOf } = makeFinder({
    ...{ workspaces: "many", now: () => 0 },
    directory: { home: "control", find: () => new Promise((resolve) => answers.push(resolve)) },
  });
  const early = placeOf(acme.id, false);
  const fresh = placeOf(acme.id, true);
  answers[1]?.({ ...acme, epoch: 2 });
  assert.deepEqual(await fresh, { epoch: 2 });
  answers[0]?.(acme);
  assert.deepEqual(await early, { epoch: 1 });
  assert.deepEqual(await placeOf(acme.id, false), { epoch: 2 });
});
