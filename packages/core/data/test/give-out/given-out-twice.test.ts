// Which records are part of a moment at which too much is given out, against a count that looks at every moment by itself.
import assert from "node:assert/strict";
import { test } from "node:test";
import { recordsAbove, type TakenOnce } from "../../src/give-out/given-out-twice.ts";

const at = (minute: number) => new Date(Date.UTC(2027, 0, 1, 0, minute)).toISOString();
const taken = (record: string, from: number | undefined, to: number | undefined, more: object = {}): TakenOnce => ({
  ...{ entry: "tak_tent", thing: "t1", countsWith: "thing", record, amount: 1, isNew: true, ...more },
  ...(from !== undefined && { startsAt: at(from) }),
  ...(to !== undefined && { endsAt: at(to) }),
});

test("a moment that is over in this very minute counts no more, and one without an end counts for ever", () => {
  const found = (...all: TakenOnce[]) => [...recordsAbove(1, all, at(10))].toSorted();
  assert.deepEqual(found(taken("a", 0, 10), taken("b", 5, 10)), []);
  assert.deepEqual(found(taken("a", 0, 11), taken("b", 5, 10), taken("c", 5, 11)), ["a", "c"]);
  assert.deepEqual(found(taken("a", 0, undefined), taken("b", 90, 91)), ["a", "b"]);
  assert.deepEqual(found(taken("a", undefined, 11), taken("b", 11, 12)), []);
});

test("the records found are those that a slow count finds, for a thousand random lists", () => {
  let last = 7;
  const next = (below: number) => {
    last = (last * 48_271) % 2_147_483_647;
    return last % below;
  };
  let wrong = 0;
  for (let round = 0; round < 1_000; round += 1) {
    const [most, now] = [next(5), next(12)];
    const all = Array.from({ length: next(9) }, (_, index) => {
      const from = next(20);
      const to = next(6) === 0 ? undefined : from + 1 + next(8);
      return taken(`r${next(8)}`, next(8) === 0 ? undefined : from, to, {
        ...{ amount: next(4), isNew: next(3) > 0, entry: `e${index}` },
      });
    });
    const slow = new Set<string>();
    for (let minute = now; minute < 40; minute += 1) {
      const there = all.filter(
        ({ startsAt = at(0), endsAt = at(99), amount }) => amount > 0 && startsAt <= at(minute) && at(minute) < endsAt,
      );
      const sum = there.reduce((so, { amount }) => so + amount, 0);
      for (const { record } of sum > most && there.some(({ isNew }) => isNew) ? there : []) {
        slow.add(record);
      }
    }
    wrong += slow.size > 0 ? 1 : 0;
    assert.deepEqual([...recordsAbove(most, all, at(now))].toSorted(), [...slow].toSorted(), JSON.stringify(all));
  }
  assert.ok(wrong > 200, "too few lists with a fault to show anything");
});
