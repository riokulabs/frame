// What `readRule` knows of a rule besides its condition (RFC 22 rules 10, 11 and 15).
import assert from "node:assert/strict";
import { test } from "node:test";
import { type RuleCondition, type RuleFunction, readRule, related } from "@unpublished/contracts";

const is = (field: string, op: string, value: unknown) => ({ field, op, value });

test("RFC 22 rule 15: each condition that was made and not used, or used twice, is known", () => {
  const [a, b] = [is("a", "eq", 1), is("b", "eq", 2)];
  const both = (one: unknown, two: unknown) => one && two;
  assert.deepEqual(readRule((({ record }) => both(record.a.eq(1), record.b.eq(2))) as RuleFunction), {
    condition: b,
    unused: [a],
    repeated: [],
    foreign: [],
  });
  assert.deepEqual(
    readRule(({ record }) => {
      const one: RuleCondition = record.a.eq(1);
      return one.or(one.not());
    }),
    { condition: { or: [a, { not: a }] }, unused: [], repeated: [a], foreign: [] },
  );
  // Inside of related records too.
  assert.deepEqual(
    readRule(({ record }) =>
      related(record, "task.ticket").some((task) => {
        task.a.eq(1);
        return task.b.eq(2);
      }),
    ),
    { condition: { relation: "task.ticket", some: b }, unused: [a], repeated: [], foreign: [] },
  );
});

test("RFC 22 rule 15: only a condition of the same call counts, and never an object made by hand", () => {
  const [a, b] = [is("a", "eq", 1), is("b", "eq", 2)];
  let outside: RuleCondition | undefined;
  readRule(({ record }) => {
    outside = record.a.eq(1);
    return record.b.eq(2);
  });
  assert.ok(outside !== undefined);
  const other = outside;
  assert.deepEqual(
    readRule(() => other),
    { condition: undefined, unused: [], repeated: [], foreign: [a] },
  );
  // What the call made is then not used: it went into a condition of the other call.
  assert.deepEqual(
    readRule(({ record }) => other.and(record.b.eq(2))),
    { condition: undefined, unused: [b], repeated: [], foreign: [{ and: [a, null] }] },
  );
  assert.deepEqual(
    readRule(({ record }) => record.b.eq(2).and(other)),
    { condition: { and: [b, null] }, unused: [], repeated: [], foreign: [a] },
  );
  for (const wrong of [{ and: [] }, true, false, undefined, null, Promise.resolve()]) {
    const any = wrong as never;
    assert.deepEqual(
      readRule(() => any),
      { condition: undefined, unused: [], repeated: [], foreign: [wrong] },
    );
    assert.deepEqual(
      readRule(({ record }) => record.b.eq(2).or(any)),
      { condition: { or: [b, null] }, unused: [], repeated: [], foreign: [wrong] },
    );
    assert.deepEqual(
      readRule(({ record }) => related(record, "task.ticket").none(() => any)),
      { condition: { relation: "task.ticket", none: null }, unused: [], repeated: [], foreign: [wrong] },
    );
  }
});

test("RFC 22 rule 11: a condition about one record never counts for another", () => {
  const isMine = is("owner", "eq", { param: "member" });
  // The ticket's owner, asked for inside of its tasks: a task has an owner too, and it would be asked about that one.
  assert.deepEqual(
    readRule(({ record, principal }) =>
      related(record, "task.ticket").some((task) => task.a.eq(1).and(record.owner.eq(principal.member))),
    ),
    {
      condition: { relation: "task.ticket", some: { and: [is("a", "eq", 1), null] } },
      ...{ unused: [], repeated: [], foreign: [isMine] },
    },
  );
  // And one about a task, carried out of there.
  const carried = readRule(({ record, principal }) => {
    let inner: RuleCondition | undefined;
    related(record, "task.ticket").some((task) => {
      inner = task.owner.eq(principal.member);
      return task.a.eq(1);
    });
    return inner as RuleCondition;
  });
  assert.deepEqual([carried.condition, carried.foreign], [undefined, [isMine]]);
});

test("RFC 22 rule 10: each function is called once, two calls do not mix, and an error comes out", () => {
  let calls = 0;
  const inside = readRule(({ record }) => {
    calls += 1;
    const nested = readRule(({ record: own }) => own.b.eq(2));
    assert.deepEqual(nested, { condition: is("b", "eq", 2), unused: [], repeated: [], foreign: [] });
    return related(record, "task.ticket").some((task) => {
      calls += 1;
      return task.a.eq(1);
    });
  });
  assert.equal(calls, 2);
  assert.deepEqual([inside.unused, inside.foreign], [[], []]);
  const mistake = new Error("no such helper");
  assert.throws(
    () =>
      readRule(() => {
        throw mistake;
      }),
    mistake,
  );
});
