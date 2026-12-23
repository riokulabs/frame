// Conditions written as functions (RFC 22 rules 10 to 15), in the form of RFC 21 rule 1.
import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import { field, type RuleCondition, type RuleFunction, readRule, related } from "@unpublished/contracts";

const right = (ask: RuleFunction): unknown => {
  const { condition, ...wrong } = readRule(ask);
  assert.deepEqual(wrong, { unused: [], repeated: [], foreign: [] });
  return condition;
};
const is = (name: string, op: string, ...value: unknown[]) => ({
  ...{ field: name, op },
  ...(value.length === 0 ? {} : { value: value[0] }),
});
/** Written in JavaScript, where nobody checks types. */
const inJavaScript = (ask: (given: never) => unknown) => readRule(ask as unknown as RuleFunction);

test("RFC 22 rule 12: each word of a field gives its comparison", () => {
  const words: [string, unknown[], unknown][] = [
    ["eq", ["x"], is("a", "eq", "x")],
    ["ne", ["x"], { not: is("a", "eq", "x") }],
    ["in", [["x", "y"]], is("a", "in", ["x", "y"])],
    ["notIn", [["x", "y"]], { not: is("a", "in", ["x", "y"]) }],
    ["lt", [1], is("a", "lt", 1)],
    ["lte", [1], is("a", "lte", 1)],
    ["gt", [1], is("a", "gt", 1)],
    ["gte", [1], is("a", "gte", 1)],
    ["contains", ["x"], is("a", "contains", "x")],
    ["startsWith", ["x"], is("a", "startsWith", "x")],
    ["isEmpty", [], is("a", "isEmpty")],
    ["isSet", [], { not: is("a", "isEmpty") }],
    ["isReadable", [], { readable: "a" }],
  ];
  for (const [word, values, expected] of words) {
    assert.deepEqual(
      right(({ record }) => record.a[word](...values)),
      expected,
    );
    // The word asks about the last record: there is a customer, and its field is not that.
    assert.deepEqual(
      right(({ record }) => record.customer.a[word](...values)),
      { relation: "customer", some: expected },
    );
  }
});

test("RFC 22 rule 12: conditions are joined and turned around", () => {
  const [a, b, c] = [is("a", "eq", 1), is("b", "eq", 2), is("c", "eq", 3)];
  assert.deepEqual(
    right(({ record }) => record.a.eq(1).and(record.b.eq(2), record.c.eq(3)).not()),
    { not: { and: [a, b, c] } },
  );
  assert.deepEqual(
    right(({ record }) => record.a.eq(1).or(record.b.eq(2).and(record.c.eq(3)))),
    { or: [a, { and: [b, c] }] },
  );
});

test("RFC 22 rule 11: fields behind relations, of plugins, and records that point to this one", () => {
  assert.deepEqual(
    right(({ record }) => record.customer.region.name.eq("north")),
    { relation: "customer", some: { relation: "region", some: is("name", "eq", "north") } },
  );
  assert.deepEqual(
    right(({ record }) => field(record, "my-key_skip").eq(true).and(field(record.customer, "my-key_skip").eq(true))),
    { and: [is("my-key_skip", "eq", true), { relation: "customer", some: is("my-key_skip", "eq", true) }] },
  );
  for (const word of ["some", "every", "none"] as const) {
    assert.deepEqual(
      right(({ record, principal }) =>
        related(record, "task.ticket")[word]((task) =>
          related(task, "step.task")[word]((step) => step.doer.eq(principal.member)),
        ),
      ),
      { relation: "task.ticket", [word]: { relation: "step.task", [word]: is("doer", "eq", { param: "member" }) } },
    );
  }
  assert.deepEqual(
    right(({ record }) => related(record.customer, "task.about").none((task) => task.open.eq(true))),
    { relation: "customer", some: { relation: "task.about", none: is("open", "eq", true) } },
  );
});

test("RFC 22 rule 12: a field that is called like a word is reached with field", () => {
  const words = ["eq", "ne", "in", "notIn", "lt", "lte", "gt", "gte", "contains", "startsWith", "isEmpty", "isSet"];
  for (const word of [...words, "isReadable"]) {
    assert.deepEqual(
      right(({ record }) => field(record, word).eq(1)),
      is(word, "eq", 1),
    );
    assert.deepEqual(
      right(({ record }) => field(record.customer, word).eq(1)),
      { relation: "customer", some: is(word, "eq", 1) },
    );
  }
});

test("RFC 22 rule 11: each name is an ordinary field, also one that every object has", async () => {
  for (const name of ["constructor", "toString", "valueOf", "then", "toJSON", "hasOwnProperty", "__proto__"]) {
    assert.deepEqual(
      right(({ record }) => record[name].eq(1)),
      is(name, "eq", 1),
    );
    assert.deepEqual(
      right(({ record }) => record.customer[name].eq(1)),
      { relation: "customer", some: is(name, "eq", 1) },
    );
    assert.deepEqual(
      right(({ record, principal }) => record.a.in(principal[name])),
      is("a", "in", { attribute: name }),
    );
  }
  let records: object[] = [];
  readRule(({ record, principal }) => {
    records = [record, record.customer, principal];
    return record.a.eq(1);
  });
  for (const record of records) {
    assert.equal(await record, record);
    assert.equal(typeof inspect(record), "string");
    assert.equal(JSON.stringify(record), "{}");
    assert.equal((record as { [Symbol.iterator]?: unknown })[Symbol.iterator], undefined);
  }
});

test("RFC 22 rule 12: the record itself is no field, so a word of it is an error and no condition", () => {
  assert.throws(() => readRule(({ record }) => record.isEmpty()), TypeError);
  assert.throws(() => readRule(({ record }) => related(record, "task.ticket").none((task) => task.isSet())), TypeError);
});

test("RFC 22 rule 12: a name that does not exist stays in the condition", () => {
  assert.deepEqual(
    right(({ record }) => record.taem.eq("x")),
    is("taem", "eq", "x"),
  );
  for (const name of [undefined, null, 1, {}]) {
    assert.deepEqual(
      right(({ record }) => field(record, name as never).eq("x")),
      { field: null, op: "eq", value: "x" },
    );
  }
});

test("RFC 21 rule 5: what is no value becomes null, which every check refuses", () => {
  const ours = (record: Record<string, unknown>) => [record, record.b, [record.b]];
  assert.deepEqual(
    right(({ record }) => record.a.in(ours(record)[2])),
    is("a", "in", [null]),
  );
  for (const at of [0, 1]) {
    assert.deepEqual(
      right(({ record }) => record.a.eq(ours(record)[at])),
      is("a", "eq", null),
    );
  }
  for (const wrong of [undefined, null, 1n, new Date(0), { param: "member" }, { attribute: "teams" }, () => "x"]) {
    assert.deepEqual(
      right(({ record }) => record.a.eq(wrong)),
      is("a", "eq", null),
    );
  }
  // Too few and too many. None is dropped: `ne` would then allow more.
  for (const [word, op] of [
    ["eq", "eq"],
    ["in", "in"],
    ["lt", "lt"],
    ["contains", "contains"],
  ] as const) {
    assert.deepEqual(
      right(({ record }) => record.a[word]()),
      is("a", op, null),
    );
  }
  // An empty list would fit every record that has a value.
  assert.deepEqual(
    right(({ record }) => record.a.notIn()),
    { not: is("a", "in", null) },
  );
  assert.deepEqual(
    right(({ record }) => record.a.notIn([])),
    { not: is("a", "in", []) },
  );
  assert.deepEqual(
    right(({ record }) => record.a.ne("x", "y")),
    { not: is("a", "eq", ["x", "y"]) },
  );
  assert.deepEqual(
    right(({ record }) => record.a.isEmpty(false)),
    is("a", "isEmpty", false),
  );
  assert.deepEqual(
    right(({ record }) => record.a.isReadable(false)),
    { readable: "a", value: false },
  );
  const { foreign } = inJavaScript(
    ({ record }: { record: Record<string, { isSet(): { not(is: boolean): unknown } }> }) =>
      record.a?.isSet().not(false),
  );
  assert.deepEqual(foreign, [false]);
});

test("RFC 22 rule 12: an amount is copied, and its currency is written like a field behind a relation", () => {
  const limit = { amount: "100", currency: "EUR" };
  const condition = right(({ record }) => record.fee.lte(limit));
  limit.amount = "9999";
  assert.deepEqual(condition, is("fee", "lte", { amount: "100", currency: "EUR" }));
  assert.throws(() => Object.assign((condition as { value: object }).value, limit), TypeError);
  assert.deepEqual(
    right(({ record }) => record.fee.currency.ne("EUR")),
    { relation: "fee", some: { not: is("currency", "eq", "EUR") } },
  );
  // What is missing or no value shows where it is checked. With anything else in it, it is no amount.
  const values: [given: unknown, written: unknown][] = [
    [{ amount: "100" }, { amount: "100" }],
    [
      { amount: {}, currency: "EUR" },
      { amount: null, currency: "EUR" },
    ],
    [{ ...limit, attribute: "teams" }, null],
    [{ ...limit, param: "member" }, null],
    [{ ...limit, [Symbol("x")]: 1 }, null],
  ];
  for (const [value, written] of values) {
    assert.deepEqual(
      right(({ record }) => record.fee.lte(value)),
      is("fee", "lte", written),
    );
  }
});

test("RFC 22 rule 12: a condition does not change", () => {
  const list = ["x"];
  let parts: RuleCondition[] = [];
  const { condition, repeated } = readRule(({ record }) => {
    const a: RuleCondition = record.a.in(list);
    list.push("y");
    parts = [a, a.and(record.b.eq(1))];
    return a;
  });
  list.push("z");
  assert.deepEqual([condition, repeated], [is("a", "in", ["x"]), [is("a", "in", ["x"])]]);
  assert.ok(parts.every((part) => Object.isFrozen(part)));
  assert.ok([condition, right(({ record }) => record.a.eq(1).not())].every((one) => Object.isFrozen(one)));
  assert.throws(() => (condition as { value: string[] }).value.push("z"), TypeError);
});
