import assert from "node:assert/strict";
import { test } from "node:test";
import { readCondition } from "@unpublished/schema";
import { access, app, faultsOf, filter, id, model, read, stored } from "./support/desk.ts";

const forms =
  'Expected: an object with only "and", "or" or "not", with "field", "op" and "value" (no "value" for "isEmpty"), ' +
  'or with "relation" and one of "some", "every" and "none".';
const urgent = { field: "urgent", op: "isEmpty" };
const urgentStored = { field: app("fld_urgent"), op: "isEmpty" };
const fromTask = { from: { collection: app("col_task"), field: app("fld_ticket") } };
const times = <T>(count: number, one: T): T[] => Array.from({ length: count }, () => one);
const nots = (count: number, inside: unknown): unknown => (count === 0 ? inside : { not: nots(count - 1, inside) });

test("RFC 21 rules 1, 3 and 9: each form, stored with owners and IDs", () => {
  const good: [unknown, unknown][] = [
    [{ and: [] }, { and: [] }],
    [{ or: [urgent, { and: [urgent] }] }, { or: [urgentStored, { and: [urgentStored] }] }],
    [{ not: urgent }, { not: urgentStored }],
    [
      { relation: "customer", some: { field: "tier", op: "eq", value: "gold" } },
      { relation: { to: app("fld_customer") }, some: { field: app("fld_tier"), op: "eq", value: "gold" } },
    ],
    [
      { relation: "assignee", some: { field: "id", op: "eq", value: id } },
      { relation: { to: app("fld_assignee") }, some: { field: { system: "id" }, op: "eq", value: id } },
    ],
    [
      { relation: "task.ticket", some: { and: [] } },
      { relation: fromTask, some: { and: [] } },
    ],
    [
      { relation: "task.ticket", every: { and: [] } },
      { relation: fromTask, every: { and: [] } },
    ],
    [
      { relation: "task.ticket", none: { and: [] } },
      { relation: fromTask, none: { and: [] } },
    ],
    [
      { relation: "csat.survey.about", none: { field: "version", op: "gt", value: 1 } },
      {
        relation: {
          from: { collection: { owner: "csat", id: "col_survey" }, field: { owner: "csat", id: "fld_about" } },
        },
        none: { field: { system: "version" }, op: "gt", value: 1 },
      },
    ],
  ];
  for (const [input, expected] of good) {
    assert.deepEqual(stored(read(input)), expected);
  }
});

test("RFC 21 rule 2: a field that a plugin added has its key in front", () => {
  const added = {
    ...model,
    collections: model.collections.map((one) =>
      one.id === "col_ticket"
        ? { ...one, fields: one.fields.map((field) => (field.name === "urgent" ? { ...field, owner: "csat" } : field)) }
        : one,
    ),
  };
  const outcome = read({ field: "csat.urgent", op: "eq", value: true }, filter, added);
  assert.deepEqual(stored(outcome), { field: { owner: "csat", id: "fld_urgent" }, op: "eq", value: true });
  assert.equal(read(urgent, filter, added).ok, false);
});

test("RFC 21 rule 1: any other key or value is refused, and no code of it runs", () => {
  let ran = false;
  const getter = Object.defineProperty({}, "and", {
    enumerable: true,
    get() {
      ran = true;
      return [];
    },
  });
  class Condition {
    and = [];
  }
  const bad: unknown[] = [
    ...[null, undefined, 7, "and", [], [urgent], {}, new Map(), getter, new Condition()],
    ...[{ and: [], or: [] }, { and: [], secret: 1 }, { AND: [] }, { field: "urgent" }, { op: "isEmpty" }],
    ...[
      { ...urgent, value: true },
      { ...urgent, value: null },
      { field: "urgent", op: "eq" },
    ],
    ...[{ ...urgent, op: "eq", value: true, secret: 1 }, { relation: "customer" }, { some: { and: [] } }],
    { relation: "task.ticket", some: { and: [] }, none: { and: [] } },
    ...[JSON.parse('{"__proto__":{"and":[]}}'), JSON.parse('{"and":[],"__proto__":{}}'), { "field,op,value": 1 }],
  ];
  for (const input of bad) {
    assert.deepEqual(faultsOf(read(input)), [["", forms]]);
    assert.deepEqual(faultsOf(read({ or: [urgent, input] })), [["or[1]", forms]]);
  }
  // Also beside a key that is right.
  const property = Object.getOwnPropertyDescriptor(getter, "and") ?? {};
  assert.deepEqual(faultsOf(read(Object.defineProperty({ or: [] }, "and", property))), [["", forms]]);
  assert.equal(ran, false);
  for (const input of [{ and: {} }, { and: null }, { and: urgent }]) {
    assert.deepEqual(faultsOf(read(input)), [["and", "Expected: a list of conditions."]]);
  }
  // A list with a gap, as JSON never has one.
  assert.deepEqual(faultsOf(read({ and: new Array(3) })), [["and", "Expected: a list of conditions."]]);
});

test("RFC 21 rule 10: names stand in a fault about the collection that is asked", () => {
  const fields =
    'Expected: one of these: "subject", "body", "size", "number", "views", "price", "score", "urgent", "due", "at", ' +
    '"seen", "priority", "cost", "cost.currency", "visit", "shift", "customer", "assignee", "status", "id" and 5 more.';
  const relations = 'Expected: one of these: "customer", "assignee", "csat.survey.about", "task.ticket".';
  const cases: [unknown, string, string][] = [
    [{ field: "secret", op: "eq", value: 1 }, "field", fields],
    [{ field: "workspace_id", op: "isEmpty" }, "field", fields],
    [{ field: 7, op: "isEmpty" }, "field", fields],
    [{ field: "urgent", op: "secret", value: 1 }, "op", 'Expected: one of these: "isEmpty", "eq".'],
    [{ relation: "secret", some: { and: [] } }, "relation", relations],
    [{ relation: "urgent", some: { and: [] } }, "relation", relations],
    [{ relation: "devices", some: { and: [] } }, "relation", relations],
    [{ relation: "task", some: { and: [] } }, "relation", relations],
    [
      { relation: "customer", every: { and: [] } },
      "every",
      'Expected: "some", because it leads to at most one record.',
    ],
    [{ relation: "customer", none: { and: [] } }, "none", 'Expected: "some", because it leads to at most one record.'],
  ];
  for (const [input, place, message] of cases) {
    assert.deepEqual(faultsOf(read(input)), [[place, message]]);
  }
});

test("RFC 21 rule 10: a fault about a related collection gives no names, also when it is the same one", () => {
  const inside: [unknown, string, string][] = [
    [{ field: "secret", op: "isEmpty" }, "field", "Expected: a field of the related collection."],
    [{ relation: "secret", some: { and: [] } }, "relation", "Expected: a relation of the related collection."],
    [{ field: "tier", op: "eq", value: "secret" }, "value", "Expected: one of the options."],
    [{ field: "stage", op: "eq", value: "secret" }, "value", "Expected: a state of this field."],
  ];
  for (const [input, place, message] of inside) {
    assert.deepEqual(faultsOf(read({ relation: "customer", some: input })), [[`some.${place}`, message]]);
  }
  const back = { relation: "ticket", some: { field: "secret", op: "isEmpty" } };
  assert.deepEqual(faultsOf(read({ relation: "task.ticket", every: { not: back } })), [
    ["every.not.some.field", "Expected: a field of the related collection."],
  ]);
});

test("RFC 21 rule 10: 20 faults at most, in their order, and `more` says whether there are others", () => {
  for (const [count, more] of [
    [20, false],
    [21, true],
  ] as const) {
    const outcome = read({ and: times(count, { field: "size", op: "eq", value: "hunter2" }) });
    assert.ok(!outcome.ok);
    assert.equal(outcome.more, more);
    assert.deepEqual(
      outcome.faults.map(({ field }) => field),
      Array.from({ length: 20 }, (_, index) => `and[${index}].value`),
    );
    assert.ok(!JSON.stringify(outcome).includes("hunter2"));
  }
});

test("RFC 21: a change to the input afterwards changes nothing that was checked", () => {
  const list = [1, 2];
  const input = { and: [{ field: "size", op: "in", value: list }, { not: { field: "size", op: "lt", value: 3 } }] };
  const outcome = read(input);
  assert.ok(outcome.ok);
  const before = JSON.stringify(outcome);
  list.push(3);
  Object.assign(input.and[1] ?? {}, { not: { and: [] } });
  input.and.pop();
  assert.equal(JSON.stringify(outcome), before);
});

test("RFC 21 rule 8: at each limit it is let through, and one above it is refused", () => {
  const list = (count: number) => ({ field: "size", op: "in", value: times(count, 3) });
  const some = (inside: unknown) => ({ relation: "customer", some: inside });
  const task = (inside: unknown) => ({ relation: "task.ticket", some: { relation: "ticket", some: inside } });
  const relations = (count: number) => ({ or: times(count, some({ and: [] })) });
  const cases: [good: unknown, bad: unknown, place: string, limit: string, most: number, options?: typeof filter][] = [
    [{ and: times(100, urgent) }, { and: times(101, urgent) }, "and[100]", "comparisons", 100],
    [{ and: times(199, { or: [] }) }, { and: times(200, { or: [] }) }, "and[199]", "conditions in all", 200],
    [nots(7, urgent), nots(8, urgent), "not.not.not.not.not.not.not.not", "levels", 8],
    [relations(10), relations(11), "or[10]", "relations", 10],
    [task({ and: [] }), task(some({ and: [] })), "some.some", "relations, one inside the other", 2],
    [list(1000), list(1001), "value", "values in a list", 1000],
    [list(500), list(501), "value", "values in a list", 500, access],
    [
      { or: times(10, list(1000)) },
      { or: [...times(10, list(1000)), list(1)] },
      ...(["or[10].value", "values in all lists", 10_000] as const),
    ],
  ];
  for (const [good, bad, place, limit, most, options] of cases) {
    assert.deepEqual(faultsOf(read(good, options)), []);
    const outcome = read(bad, options);
    assert.deepEqual(outcome.ok ? [] : outcome.faults, [
      { field: place, message: `Expected: at most ${most} ${limit}.`, limit: { most, found: most + 1 } },
    ]);
  }
});

test("RFC 21 rule 10: a limit is one fault with the number found, and the others come when the size is right", () => {
  const wrong = times(30, { field: "secret", op: "isEmpty" });
  const long = { field: "size", op: "in", value: times(6000, 3) };
  const outcome = read({ and: [...wrong, ...times(250, urgent), long, long] });
  assert.deepEqual(outcome.ok || [outcome.more, outcome.faults.map(({ field, limit }) => [field, limit])], [
    false,
    [
      ["and[100]", { most: 100, found: 282 }],
      ["and[199]", { most: 200, found: 283 }],
      ["and[281].value", { most: 10_000, found: 12_000 }],
      ["and[280].value", { most: 1000, found: 6000 }],
      ["and[281].value", { most: 1000, found: 6000 }],
    ],
  ]);
});

test("RFC 21 rule 8: a condition at every limit at once is let through", () => {
  const list = { field: "size", op: "in", value: times(1000, 3) };
  const nested = { relation: "task.ticket", some: { relation: "ticket", some: urgent } };
  // 10 relations, 5 + 95 comparisons with 10 lists, 8 levels, and empty ones up to 200 objects.
  const parts = [...times(5, nested), ...times(10, list), ...times(84, urgent), nots(6, urgent)];
  const objects = 1 + 5 * 3 + 10 + 84 + 7;
  assert.deepEqual(faultsOf(read({ and: [...parts, ...times(200 - objects, { or: [] })] })), []);
});

test("RFC 21 rule 8: what is endless, or far too large, gives a fault and ends", () => {
  const round: { and: unknown[] } = { and: [] };
  round.and.push(round, round);
  let deep: unknown = urgent;
  for (let level = 0; level < 100_000; level += 1) {
    deep = { not: deep };
  }
  const wide = { and: times(100_000, { and: [] }) };
  const long = { field: "size", op: "in", value: times(1_000_000, 3) };
  for (const input of [round, deep, wide, long, { and: new Array(4_000_000_000) }]) {
    assert.ok(faultsOf(read(input)).length > 0);
  }
});

test("RFC 21 rule 10: no fault holds a value, wherever it stands", () => {
  const marked = "hunter2";
  const inputs: unknown[] = [
    ...[marked, { [marked]: 1 }, { and: marked }, { and: [marked] }, { not: marked }, { or: [{ not: [marked] }] }],
    ...[
      { field: marked, op: "eq", value: 1 },
      { field: "size", op: marked, value: 1 },
      { relation: marked, some: urgent },
    ],
    ...["subject", "size", "views", "price", "urgent", "due", "seen", "priority", "customer", "status"].flatMap(
      (field) =>
        ["eq", "in", "lt", "contains"].flatMap((op) =>
          [marked, [marked], { param: marked }].map((value) => ({ field, op, value })),
        ),
    ),
  ];
  for (const input of inputs) {
    for (const options of [filter, access]) {
      for (const outcome of [read(input, options), read({ relation: "customer", some: input }, options)]) {
        assert.ok(!outcome.ok, JSON.stringify(input));
        assert.ok(!JSON.stringify(outcome).includes(marked), JSON.stringify(outcome));
      }
    }
  }
});

test("RFC 21: a collection that the model does not have is a mistake of the caller", () => {
  assert.throws(() => readCondition(model, app("col_none"), { and: [] }, filter), TypeError);
  assert.throws(() => readCondition(model, { owner: "csat", id: "col_ticket" }, { and: [] }, filter), TypeError);
  assert.equal(readCondition(model, { owner: "csat", id: "col_survey" }, { and: [] }, filter).ok, true);
  assert.equal(
    readCondition(
      model,
      { owner: "core", id: "col_member" },
      { relation: "ticket.assignee", none: { and: [] } },
      filter,
    ).ok,
    true,
  );
  // The model has no fields of a member, but those that every record has.
  assert.deepEqual(faultsOf(read({ relation: "assignee", some: { field: "state", op: "isEmpty" } })), [
    ["some.field", "Expected: a field of the related collection."],
  ]);
});

test("RFC 21 rule 10: with isRelated, no fault names what the collection has", () => {
  const wrong: [input: unknown, fault: string[]][] = [
    [{ field: "zz", op: "isEmpty" }, ["field", "Expected: a field of the related collection."]],
    [{ relation: "zz", some: { and: [] } }, ["relation", "Expected: a relation of the related collection."]],
    [{ field: "status", op: "eq", value: "zz" }, ["value", "Expected: a state of this field."]],
    [{ field: "priority", op: "eq", value: "zz" }, ["value", "Expected: one of the options."]],
  ];
  for (const [input, fault] of wrong) {
    assert.deepEqual(faultsOf(read(input, { ...filter, isRelated: true })), [fault]);
  }
});
