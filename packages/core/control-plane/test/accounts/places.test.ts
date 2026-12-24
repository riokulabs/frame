// How many hashes a process computes at the same time, and who is next (RFC 52 rule 18).
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { Places } from "../../src/accounts/places.ts";

/** Work that the test ends. `begun` has the names in the order in which it was their turn. */
function desk() {
  const places = new Places();
  const begun: string[] = [];
  const ends = new Map<string, () => void>();
  const ask = async (name: string, address = name, sender = name) => {
    const outcome = await places.during(address, sender, async () => {
      begun.push(name);
      await new Promise<void>((end) => ends.set(name, end));
      return { name };
    });
    return outcome?.name;
  };
  const end = async (name: string) => {
    ends.get(name)?.();
    await setImmediate();
  };
  return { places, begun, ask, end };
}
const names = (count: number, from = 0) => Array.from({ length: count }, (_, index) => `n${from + index}`);

test("(S) RFC 52 rule 18: 3 at work and 60 waiting, the 64th gets none, and the one that waited longest is next", async () => {
  const { begun, ask, end } = desk();
  const all = names(63).map((name) => ask(name));
  await setImmediate();
  assert.deepEqual(begun, names(3));
  assert.equal(await ask("late"), undefined);
  await end("n1");
  assert.deepEqual(begun, names(4));
  // Its place is free for one more, who is last.
  const last = ask("last");
  assert.equal(await ask("later"), undefined);
  for (const name of [...names(63), "last"]) {
    await end(name);
  }
  assert.deepEqual(await Promise.all([...all, last]), [...names(63), "last"]);
  assert.deepEqual(begun, [...names(63), "last"]);
});

test("(S) RFC 52 rule 18: one address has 3 places and one sender 10, at work or waiting", async () => {
  const { ask, end } = desk();
  const ofAna = names(3).map((name) => ask(name, "ana", name));
  assert.equal(await ask("fourth", "ana"), undefined);
  const ofOffice = names(10, 10).map((name) => ask(name, name, "office"));
  assert.equal(await ask("eleventh", "eleventh", "office"), undefined);
  // An address with the name of a sender is not that sender.
  const other = ask("other", "office", "ana");
  await end("n0");
  const again = ask("again", "ana");
  for (const name of [...names(3), ...names(10, 10), "other", "again"]) {
    await end(name);
  }
  const done = await Promise.all([...ofAna, ...ofOffice, other, again]);
  assert.deepEqual(done, [...names(3), ...names(10, 10), "other", "again"]);
});

test("(S) RFC 52 rule 18: beside somebody who asks for more all the time, another person gets in", async () => {
  const { begun, ask, end } = desk();
  let count = 0;
  const askMore = () => {
    for (let more = 0; more < 20; more += 1) {
      count += 1;
      ask(`greedy${count}`, `greedy${count}`, "greedy");
    }
  };
  askMore();
  const ben = ask("ben");
  await setImmediate();
  for (let round = 0; !begun.includes("ben"); round += 1) {
    assert.ok(round < 10, "Ben waits behind more than the 10 of the other sender.");
    await end(begun[round] ?? "");
    askMore();
  }
  await end("ben");
  assert.equal(await ben, "ben");
});

test("RFC 52 rule 18: work that fails gives its place back", async () => {
  const { places, ask, end } = desk();
  for (let time = 0; time < 5; time += 1) {
    await assert.rejects(
      places.during("ana", "home", () => Promise.reject(new Error("away"))),
      { message: "away" },
    );
  }
  const next = ask("ana");
  await end("ana");
  assert.equal(await next, "ana");
});
