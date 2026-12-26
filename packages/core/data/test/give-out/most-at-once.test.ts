// How many bookings meet at a moment that somebody asks for. More than one means that the tent is taken.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Asking, mostAtOnce } from "../../src/give-out/most-at-once.ts";
import type { TakenPart } from "../../src/give-out/taken-by.ts";

/** By the time of one day. `undefined`: it has no start, or no end. */
const time = (from?: string, to?: string, amount = 1): TakenPart => ({
  amount,
  ...(from !== undefined && { startsAt: `2026-08-09T${from}Z` }),
  ...(to !== undefined && { endsAt: `2026-08-09T${to}Z` }),
});
const [eight, nine, ten, eleven, twelve] = [
  "08:00:00.000",
  "09:00:00.000",
  "10:00:00.000",
  "11:00:00.000",
  "12:00:00.000",
];
const fresh = (...now: TakenPart[]): Asking => ({ before: [], now });
const changed = (before: TakenPart, ...now: TakenPart[]): Asking => ({ before: [before], now });

test("two bookings meet only at a moment that both have: the start belongs to it, and the end does not", () => {
  const cases: readonly (readonly [what: string, taken: TakenPart, asked: TakenPart, most: number])[] = [
    ["from the end on", time(eight, ten), time(ten, twelve), 1],
    ["a millisecond before the end", time(eight, ten), time("09:59:59.999", twelve), 2],
    ["until the start", time(ten, twelve), time(eight, ten), 1],
    ["a millisecond behind the start", time(ten, twelve), time(eight, "10:00:00.001"), 2],
    ["inside", time(eight, twelve), time(nine, ten), 2],
    ["around", time(nine, ten), time(eight, twelve), 2],
    ["the same", time(eight, ten), time(eight, ten), 2],
    ["both without an end", time(eight), time(twelve), 2],
    ["before one without an end", time(ten), time(eight, ten), 1],
    ["one that is taken for ever, and a period that is long over", time(), time(eight, nine), 2],
    ["for ever, beside a period that is long over", time(eight, nine), time(), 2],
  ];
  for (const [what, taken, asked, most] of cases) {
    assert.equal(mostAtOnce([taken], [fresh(asked)]), most, what);
  }
  // Six until ten and four from then on are six at once, and not ten.
  assert.equal(mostAtOnce([time(eight, nine), time(nine, ten), time(eight, ten)], [fresh(time(eight, ten))]), 3);
  assert.equal(mostAtOnce([], [fresh(time(eight, ten))]), 1);
});

test("only a moment counts at which a booking takes more than before", () => {
  const [mine, twice] = [time(eight, ten), [time(eight, nine)]];
  assert.equal(mostAtOnce(twice, [changed(mine, mine)]), 0, "another field changed");
  assert.equal(mostAtOnce(twice, [changed(mine, time(eight, nine))]), 0, "a shorter period");
  assert.equal(mostAtOnce(twice, [changed(mine)]), 0, "canceled");
  assert.equal(mostAtOnce([], []), 0);
  // It is made longer, while its old part is given out twice already.
  assert.equal(mostAtOnce(twice, [changed(mine, time(eight, eleven))]), 1, "the new part is free");
  assert.equal(mostAtOnce([...twice, time(ten, twelve)], [changed(mine, time(eight, eleven))]), 2, "somebody has it");
  assert.equal(mostAtOnce(twice, [fresh(mine)]), 2, "it was canceled, and asks for all of it again");
});

test("all that one action changes counts together", () => {
  const [early, late] = [time(eight, ten), time(ten, twelve)];
  assert.equal(mostAtOnce([], [changed(early, late), changed(late, early)]), 1, "they change places");
  assert.equal(mostAtOnce([], [changed(early, late), changed(late, late)]), 2, "only one of them moves");
  assert.equal(mostAtOnce([], [fresh(early), fresh(early)]), 2, "two new ones for the same time");
  assert.equal(mostAtOnce([], [fresh(early, early)]), 2, "one booking with two entries for the same tent");
  assert.equal(mostAtOnce([early], [changed(early), fresh(early)]), 2, "one goes, and somebody else has it too");
});

test("chairs are added up at a moment, and only who takes more of them than before asks", () => {
  const chairs = (amount: number, from = eight, to = twelve) => time(from, to, amount);
  // Six until ten and four from then on: never ten at once.
  const others = [chairs(6, eight, ten), chairs(4, ten)];
  assert.equal(mostAtOnce(others, [fresh(chairs(4))]), 10);
  assert.equal(mostAtOnce(others, [fresh(chairs(5))]), 11);
  const mine = chairs(3);
  assert.equal(mostAtOnce(others, [changed(mine, chairs(4))]), 10, "one more: all four count beside the others");
  assert.equal(mostAtOnce(others, [changed(mine, chairs(2))]), 0, "one less");
  assert.equal(mostAtOnce(others, [changed(mine, chairs(4, ten))]), 8, "one more, and only for the second half");
  assert.equal(mostAtOnce(others, [changed(mine, chairs(1), chairs(2))]), 0, "the same in two entries");
  assert.equal(mostAtOnce([], [changed(mine, chairs(1)), changed(chairs(1), chairs(3))]), 4, "one hands on two");
});

test("a restored booking does not ask for what is over, and a new one beside it does", () => {
  const back: Asking = { ...fresh(time(eight, twelve)), restoredAt: `2026-08-09T${ten}Z` };
  assert.equal(mostAtOnce([time(eight, ten)], [back]), 1, "somebody had it until now");
  assert.equal(mostAtOnce([time(eleven, twelve)], [back]), 2, "somebody has it later");
  assert.equal(mostAtOnce([time(eight, nine)], [{ ...back, now: [time(eight, ten)] }]), 0, "all of it is over");
  assert.equal(mostAtOnce([time(eight, nine)], [back, fresh(time(eight, nine))]), 3, "a new one asks for its past");
});

/** The next number below `below`. The same seed gives the same numbers. */
function numbersFrom(seed: number): (below: number) => number {
  let last = seed + 1;
  return (below) => {
    last = (last * 48_271) % 2_147_483_647;
    return last % below;
  };
}
const minute = (at: number) => new Date(Date.UTC(2026, 7, 9, 8, at)).toISOString();

test("5,000 generated actions get the same answer as from looking at each minute", () => {
  /** In minutes. -1 and 99 lie outside of all others. */
  type Minutes = readonly [from: number, to: number, amount: number];
  const seen = new Set<number>();
  for (let seed = 0; seed < 5_000; seed += 1) {
    const next = numbersFrom(seed);
    const some = (most: number): Minutes[] =>
      Array.from({ length: next(most + 1) }, () => {
        const from = next(12);
        return [next(8) === 0 ? -1 : from, next(6) === 0 ? 99 : from + 1 + next(6), 1 + next(3)];
      });
    const others = some(4);
    const own = Array.from({ length: 1 + next(3) }, () => ({
      ...{ before: some(2), now: some(2), restored: next(3) === 0 ? next(14) : undefined },
    }));
    const at = (times: readonly Minutes[], now: number) =>
      times.reduce((sum, [from, to, amount]) => (from <= now && now < to ? sum + amount : sum), 0);
    let expected = 0;
    for (let now = -1; now < 99; now += 1) {
      const asks = own.some(
        ({ before, now: after, restored = -1 }) => at(after, now) > at(before, now) && now >= restored,
      );
      const given = at(others, now) + own.reduce((sum, { now: after }) => sum + at(after, now), 0);
      expected = asks && given > expected ? given : expected;
    }
    const timeOf = ([from, to, amount]: Minutes): TakenPart => ({
      amount,
      ...(from !== -1 && { startsAt: minute(from) }),
      ...(to !== 99 && { endsAt: minute(to) }),
    });
    const found = mostAtOnce(
      others.map(timeOf),
      own.map(({ before, now, restored }) => ({
        ...{ before: before.map(timeOf), now: now.map(timeOf) },
        ...(restored !== undefined && { restoredAt: minute(restored) }),
      })),
    );
    assert.equal(found, expected, `seed ${seed}: ${JSON.stringify({ others, own })}`);
    seen.add(found);
  }
  assert.ok(
    [0, 1, 2, 3, 4, 5, 10].every((one) => seen.has(one)),
    [...seen].join(),
  );
});
