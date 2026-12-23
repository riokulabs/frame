// The rules with a clock and a directory made of values are in find.test.ts. Here are the real list and both servers.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Directory, type DirectoryRow, openDirectory } from "@unpublished/database";
import { type FinderOptions, makeFinder, WorkspaceError } from "../src/find.ts";
import { engine, openDesk } from "./support/database.ts";

const idOf = (last: string) => `019b0000-0000-7000-8000-${last.padStart(12, "0")}`;
const acme: DirectoryRow = { id: idOf("a1"), name: "acme", state: "active", epoch: 1 };
const hospital: DirectoryRow = {
  ...{ id: idOf("b2"), name: "hospital", state: "active", epoch: 4, database: "frame_hospital" },
};
const begun: DirectoryRow = { id: idOf("c3"), name: "begun", state: "provisioning", epoch: 1 };
const found = { id: acme.id, name: "acme", isolated: false, state: "active" };
const foundHospital = { id: hospital.id, name: "hospital", isolated: true, state: "active" };

/** The list in a database of its own, with these rows. */
async function listOf(t: TestContext, ...rows: readonly DirectoryRow[]) {
  const { options, closing } = await openDesk(t);
  const opened = async () => {
    const directory = await openDirectory(options);
    closing.push(directory.close);
    return directory;
  };
  const directory = await opened();
  for (const row of rows) {
    await directory.add(row);
  }
  return { options, opened, directory };
}

async function open(t: TestContext, workspaces: FinderOptions["workspaces"] = "many") {
  const { options, opened, directory } = await listOf(t, acme, hospital, begun);
  const state: { time: number; directory: Directory } = { time: 0, directory };
  const askedFor: string[] = [];
  const finderOf = () =>
    makeFinder({
      ...{ workspaces, now: () => state.time },
      directory: {
        home: directory.home,
        find(by) {
          askedFor.push(...Object.values(by));
          return state.directory.find(by);
        },
      },
    });
  /** Its connections are gone, as when nobody reaches the server. */
  const goAway = async () => {
    const gone = await opened();
    await gone.close();
    state.directory = gone;
  };
  /** From now on, this other real list answers. */
  const turnTo = (other: Directory) => {
    state.directory = other;
  };
  const seconds = (count: number) => {
    state.time += count * 1000;
  };
  return { ...finderOf(), finderOf, directory, options, askedFor, goAway, turnTo, seconds };
}
/** Until the question in the background has its answer. */
async function until(isSo: () => Promise<boolean>) {
  for (let tries = 0; !(await isSo()); tries += 1) {
    assert.ok(tries < 500, "It never came.");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
const isUnavailable = (error: unknown) => {
  assert.ok(error instanceof WorkspaceError);
  const { code, message } = error;
  assert.deepEqual(
    [code, message],
    ["workspace.unavailable", "This workspace cannot be used right now. Try again later."],
  );
  return true;
};

test(`${engine}: RFC 35 rules 11 and 34: a workspace is found by its ID and its name, with the home of the real list`, async (t) => {
  const { find, placeOf, options } = await open(t);
  for (const [row, expected] of [
    [acme, found],
    [hospital, foundHospital],
  ] as const) {
    assert.deepEqual(await find({ id: row.id }), expected);
    assert.deepEqual(await find({ name: row.name }), expected);
  }
  assert.deepEqual(await placeOf(acme.id, false), { epoch: 1 });
  assert.deepEqual(await placeOf(hospital.id, true), {
    ...{ epoch: 4, isolated: { database: "frame_hospital", home: options.name } },
  });
});

test(`${engine}: (S) RFC 35 rules 8 and 11: unknown, not ready and none named are the same answer`, async (t) => {
  const { find, placeOf, directory } = await open(t);
  await directory.add({ ...acme, id: idOf("d4"), name: "default" });
  const all = ["only", { name: "nobody" }, { id: idOf("ff") }, { name: "begun" }, { id: begun.id }] as const;
  for (const by of all) {
    assert.equal(await find(by), undefined, JSON.stringify(by));
  }
  assert.deepEqual([await placeOf(begun.id, true), await placeOf(idOf("ff"), true)], [undefined, undefined]);
});

test(`${engine}: RFC 35 rule 7: with one workspace, the one called default is meant`, async (t) => {
  const { find, directory } = await open(t, "one");
  await directory.add({ ...acme, id: idOf("d4"), name: "default" });
  assert.deepEqual(await find("only"), { ...found, id: idOf("d4"), name: "default" });
});

test(`${engine}: RFC 35 rules 12 and 13: 14, 16, 59 and 61 seconds, with the list and without it`, async (t) => {
  const { find, placeOf, askedFor, goAway, turnTo, seconds } = await open(t);
  const later = await listOf(t, { ...acme, epoch: 2 }, hospital);
  const epoch = async () => (await placeOf(acme.id, false))?.epoch;
  assert.deepEqual([await find({ name: "acme" }), await find({ name: "acme" })], [found, found]);
  assert.deepEqual(askedFor, ["acme"]);
  turnTo(later.directory);
  seconds(14);
  assert.deepEqual([await epoch(), askedFor.length], [1, 1]);
  seconds(2);
  // What is kept still answers, and the list is asked in the background.
  assert.deepEqual([await epoch(), askedFor.length], [1, 2]);
  await until(async () => (await epoch()) === 2);

  await goAway();
  seconds(59);
  assert.equal(await epoch(), 2);
  await assert.rejects(find({ name: "hospital" }), isUnavailable);
  seconds(2);
  await until(() => find({ name: "acme" }).then(() => false, isUnavailable));
  turnTo(later.directory);
  assert.deepEqual([await find({ name: "acme" }), await find({ name: "hospital" })], [found, foundHospital]);
});

test(`${engine}: (S) RFC 35 rule 13: asked afresh with the list away, what was kept does not count`, async (t) => {
  const { find, placeOf, goAway, turnTo, seconds } = await open(t);
  const later = await listOf(t, { ...acme, epoch: 7 });
  await find({ name: "acme" });
  seconds(10);
  await goAway();
  await assert.rejects(placeOf(acme.id, true), isUnavailable);
  assert.deepEqual(await placeOf(acme.id, false), { epoch: 1 });
  turnTo(later.directory);
  assert.deepEqual(await placeOf(acme.id, true), { epoch: 7 });
});

test(`${engine}: (S) RFC 35 rule 12: one that is no longer active is gone after 60 seconds on each server, however often it is asked for`, async (t) => {
  const { finderOf, turnTo, seconds } = await open(t);
  const later = await listOf(t, { ...acme, state: "provisioning" });
  const servers = [finderOf(), finderOf(), finderOf()];
  for (const { find } of servers) {
    assert.deepEqual(await find({ name: "acme" }), found);
  }
  turnTo(later.directory);
  // The first is asked all the time, the second once more in between, and the third not at all.
  for (let second = 0; second < 60; second += 1) {
    seconds(1);
    await servers[0]?.find({ name: "acme" });
    if (second === 30) {
      await servers[1]?.find({ id: acme.id });
    }
  }
  for (const [index, { find, placeOf }] of servers.entries()) {
    await until(async () => (await find({ name: "acme" })) === undefined);
    assert.deepEqual(
      [await find({ id: acme.id }), await placeOf(acme.id, false)],
      [undefined, undefined],
      String(index),
    );
  }
});

test(`${engine}: (S) RFC 35 rule 11: 200 look-ups of two workspaces at once, and each gets its own`, async (t) => {
  const { finderOf } = await open(t);
  const looks = Array.from({ length: 200 }, (_, index) => {
    const [row, expected] = index % 2 === 0 ? ([acme, found] as const) : ([hospital, foundHospital] as const);
    return { row, expected, by: index % 4 < 2 ? { id: row.id } : { name: row.name } };
  });
  // Many finders, so that many questions reach the server at once and not only four.
  const finders = Array.from({ length: 20 }, finderOf);
  const answers = await Promise.all(looks.map(({ by }, index) => finders[index % 20]?.find(by)));
  assert.deepEqual(
    answers,
    looks.map(({ expected }) => expected),
  );
  const places = await Promise.all(looks.map(({ row }, index) => finders[index % 20]?.placeOf(row.id, true)));
  assert.deepEqual(
    places.map((place) => place?.epoch),
    looks.map(({ row }) => row.epoch),
  );
});

test(`${engine}: RFC 35 rule 12: 10,001 wrong names do not push out a workspace, and the list still answers`, async (t) => {
  const { find, askedFor } = await open(t);
  await find({ name: "acme" });
  // Alone, so that it is the oldest one.
  assert.equal(await find({ name: "wrong-0" }), undefined);
  for (let from = 1; from <= 10_000; from += 100) {
    const names = Array.from({ length: Math.min(100, 10_001 - from) }, (_, index) => `wrong-${from + index}`);
    assert.deepEqual(new Set(await Promise.all(names.map((name) => find({ name })))), new Set([undefined]));
  }
  assert.equal(askedFor.length, 10_002);
  assert.deepEqual(await find({ name: "acme" }), found);
  await find({ name: "wrong-10000" });
  assert.equal(askedFor.length, 10_002);
  await find({ name: "wrong-0" });
  assert.equal(askedFor.length, 10_003);
});
