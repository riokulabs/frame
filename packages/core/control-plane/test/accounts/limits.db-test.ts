// However many try at the same moment, no more than the limit get through (RFC 52 rules 3, 5 and 7).
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { DatabaseError, openDatabase, type Tries, triesOf } from "@unpublished/database";
import { aboutOf, type Limit, type Tried, tryOnce } from "../../src/accounts/limits.ts";
import { engine, openDesk } from "../support/database.ts";
import { wayThatCanBeCut } from "./support/people.ts";

const day = 24 * 60 * 60 * 1000;
/** As long as a real one, 43 characters. */
const limit = (name: string, most = 10): Limit => ({ about: name.padEnd(43, "x"), seconds: 900, most });
const [ana, network] = [limit("ana"), limit("network", 3)];

async function prepare(t: TestContext) {
  const { database, options } = await openDesk(t);
  const tries = triesOf(database);
  const counts = (...limits: readonly Limit[]) => Promise.all(limits.map(({ about }) => tries.countTries(about)));
  return { options, tries, counts };
}

function undoOf(tried: Tried): () => Promise<void> {
  assert.ok(tried !== "reached");
  return tried.undo;
}

async function throughOf(tries: Tries, times: number, ...limits: readonly Limit[]): Promise<number> {
  let through = 0;
  for (let time = 0; time < times; time += 1) {
    through += (await tryOnce(tries, limits)) === "reached" ? 0 : 1;
  }
  return through;
}

/** How many of 40 at the same moment got through, 20 from each of two processes, in each of 50 rounds. */
async function rounds(t: TestContext, countsAgain: boolean): Promise<number[]> {
  const { options } = await prepare(t);
  const { password, keyOf: _, ...others } = options;
  const TEST_OPTIONS = JSON.stringify({ ...others, password: password?.reveal(), times: 20, countsAgain });
  const processes = [1, 2].map(() =>
    fork(join(import.meta.dirname, "support/limits-process.ts"), { env: { TEST_OPTIONS }, timeout: 60_000 }),
  );
  const ended = Promise.all(processes.map((one) => once(one, "exit")));
  try {
    await Promise.all(processes.map((one) => once(one, "message")));
    const through: number[] = [];
    for (let round = 0; round < 50; round += 1) {
      const answers = processes.map((one) => once(one, "message"));
      for (const one of processes) {
        one.send(limit(`round ${round} `).about);
      }
      const [[first], [second]] = (await Promise.all(answers)) as [[number], [number]];
      through.push(first + second);
    }
    return through;
  } finally {
    for (const one of processes) {
      one.kill();
    }
    // The database is dropped next, and nobody may be connected then.
    await ended;
  }
}

test(`${engine}: (S) RFC 52 rule 3: of 40 at the same moment from two processes, never more than 10 get through`, async (t) => {
  const through = await rounds(t, true);
  assert.equal(through.length, 50);
  assert.ok(Math.max(...through) <= 10, through.join(" "));
});

test(`${engine}: (S) RFC 52 rule 3: the test above can fail: without the second counting, more than 10 get through`, async (t) => {
  const through = await rounds(t, false);
  assert.ok(Math.max(...through) > 10, through.join(" "));
});

test(`${engine}: S-033.2: one after another, 10 of 15 get through, and ended ones do not count, with a clock that is wrong by a day`, async (t) => {
  const { tries } = await prepare(t);
  for (const wrong of [-day, day]) {
    const one = limit(`clock ${wrong} `);
    for (let time = 0; time < 10; time += 1) {
      await tries.addTry(one.about, -1);
    }
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() + wrong });
    assert.equal(await throughOf(tries, 15, one), 10);
    t.mock.timers.reset();
  }
});

test(`${engine}: RFC 52 rule 3: if the second of two limits is reached, no row stays`, async (t) => {
  const { tries, counts } = await prepare(t);
  assert.equal(await throughOf(tries, 3, network), 3);
  assert.equal(await tryOnce(tries, [ana, network]), "reached");
  assert.deepEqual(await counts(ana, network), [0, 3]);
  // The same when others take the last place between the two countings.
  const last = limit("last", 1);
  const crowded: Tries = {
    ...tries,
    addTry: async (about, seconds) => {
      const id = await tries.addTry(about, seconds);
      if (about === last.about) {
        await tries.addTry(about, seconds);
      }
      return id;
    },
  };
  assert.equal(await tryOnce(crowded, [ana, last]), "reached");
  assert.deepEqual(await counts(ana, last), [0, 1]);
});

test(`${engine}: RFC 52 rule 9: undo takes back the own rows and no other, so one more gets through`, async (t) => {
  const { tries, counts } = await prepare(t);
  await tryOnce(tries, [network]);
  assert.equal(await throughOf(tries, 9, ana), 9);
  const undo = undoOf(await tryOnce(tries, [ana, network]));
  assert.equal(await tryOnce(tries, [ana]), "reached");
  assert.deepEqual(await counts(ana, network), [10, 2]);
  await undo();
  await undo();
  assert.deepEqual(await counts(ana, network), [9, 1]);
  assert.equal(await throughOf(tries, 2, ana), 1);
});

test(`${engine}: RFC 52 rule 7: if the connection breaks before the second counting, that is an error and never "allowed"`, async (t) => {
  const { options, counts } = await prepare(t);
  const { place, cut } = await wayThatCanBeCut(t);
  const database = await openDatabase({ ...options, ...place, max: 1 });
  t.after(() => database.close(AbortSignal.timeout(2000)));
  const tries = triesOf(database);
  const breaking: Tries = {
    ...tries,
    addTry: async (about, seconds) => {
      const id = await tries.addTry(about, seconds);
      cut();
      return id;
    },
  };
  const isAway = (error: unknown) => error instanceof DatabaseError && error.code === "database.unavailable";
  await assert.rejects(tryOnce(breaking, [ana]), isAway);
  await assert.rejects(tryOnce(tries, [ana]), isAway);
  // It counts as a try.
  assert.deepEqual(await counts(ana), [1]);
});

test(`${engine}: (S) RFC 52 rule 5: the database gets neither the address nor the sender`, async (t) => {
  const { tries } = await prepare(t);
  const key = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const given: unknown[] = [];
  const seen: Tries = {
    ...tries,
    countTries: (about) => tries.countTries(about).finally(() => given.push(about)),
    addTry: (about, seconds) => tries.addTry(about, seconds).finally(() => given.push(about, seconds)),
  };
  const [address, sender] = ["marked@example.com", "203.0.113.77"];
  const limits = [
    { about: await aboutOf(key, "account", address), seconds: 900, most: 10 },
    { about: await aboutOf(key, "network", sender), seconds: 900, most: 100 },
  ];
  assert.notEqual(await tryOnce(seen, limits), "reached");
  assert.equal(given.length, 8);
  const text = given.join(" ");
  assert.deepEqual([text.includes("marked"), text.includes("203.0.113")], [false, false]);
});
