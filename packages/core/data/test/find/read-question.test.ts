import assert from "node:assert/strict";
import { test } from "node:test";
import { readQuestion } from "../../src/find/read-question.ts";
import { model, pointing, ref, sortable } from "./support/helpdesk.ts";

const read = (question: unknown) => readQuestion(model, question);
const about = (rest: object) => read({ from: "ticket", ...rest });
/** The code, and the place of each fault. */
function refused(outcome: ReturnType<typeof read>): unknown[] {
  assert.ok(!outcome.ok, "It was not refused.");
  return [outcome.code, ...outcome.faults.map(({ field: place = "" }) => place)];
}
function good(outcome: ReturnType<typeof read>) {
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.question;
}
const urgent = { field: "aboolean", op: "eq", value: true };
const times = <T>(count: number, one: T): T[] => Array.from({ length: count }, () => one);

test("RFC 27 rules 1 and 9: a question with only from has 25 records, and no order of its own", () => {
  assert.deepEqual(good(read({ from: "ticket" })), { collection: ref("col_ticket"), include: [], sort: [], limit: 25 });
  assert.deepEqual(good(read({ from: "core.member" })).collection, { owner: "core", id: "col_member" });
});

test("RFC 27 rules 1, 2, 5, 7 and 9: every key, with owners and IDs in place of names", () => {
  const where = { and: [urgent] };
  const question = {
    ...{ from: "ticket", where, select: ["astring", "id", "photo", "devices", "csat.score", "astring"] },
    ...{ sort: ["-priority", "customer.number", "createdAt"], limit: 200, after: "9f2c81d4.k3Jx" },
    ...{ count: "capped", strong: false, include: {} },
  };
  assert.deepEqual(good(read(question)), {
    collection: ref("col_ticket"),
    where: {
      kind: "filter",
      condition: { and: [{ field: ref("fld_aboolean"), op: "eq", value: true, form: "boolean" }] },
    },
    select: [
      ...[ref("fld_astring"), { system: "id" }, ref("fld_photo"), ref("fld_devices")],
      { owner: "csat", id: "fld_score" },
    ],
    include: [],
    sort: [
      { name: "priority", field: ref("fld_priority"), type: "enum", descending: true },
      {
        ...{ name: "customer.number", field: ref("fld_number"), type: "number", descending: false },
        over: { relation: ref("fld_customer"), collection: ref("col_customer") },
      },
      { name: "createdAt", field: { system: "createdAt" }, type: "datetime", descending: false },
    ],
    ...{ limit: 200, after: "9f2c81d4.k3Jx", count: "capped", strong: false },
  });
  assert.equal(good(about({ count: "exact", strong: true, offset: 0 })).offset, 0);
});

test("RFC 27 rule 1: each key with a value of another kind is refused at its place", () => {
  const wrong: [key: string, values: unknown[]][] = [
    ["from", [undefined, null, 1, "", "tickets", "toString", "col_ticket", ["ticket"]]],
    ["where", [null, 1, "a", [], {}]],
    ["select", [null, "astring", {}, 1]],
    ["include", [null, "customer", ["customer"], 1]],
    ["sort", [null, "astring", {}, 1]],
    ["limit", [null, "25", 0, -1, 1.5, 200.5, Number.NaN, Number.POSITIVE_INFINITY]],
    ["after", [null, 1, {}]],
    ["offset", [null, "0", -1, 0.5]],
    ["count", [null, true, "all", "toString"]],
    ["strong", [null, "true", 1]],
  ];
  for (const [key, values] of wrong) {
    for (const value of values) {
      assert.deepEqual(refused(about({ [key]: value })), ["input.invalid", key], `${key}: ${JSON.stringify(value)}`);
    }
  }
  for (const value of [undefined, null, "ticket", ["ticket"], new Map()]) {
    assert.deepEqual(refused(read(value)), ["input.invalid", ""]);
  }
});

test("RFC 27 rule 1: another key is refused, also one that every object inherits", () => {
  for (const key of ["Limit", "groupBy", "toString", "__proto__", "constructor"]) {
    assert.deepEqual(refused(read(JSON.parse(`{ "from": "ticket", "${key}": 1 }`))), ["input.invalid", key]);
  }
  const [, place] = refused(about({ [`${"a".repeat(150)}\n`]: 1 }));
  assert.equal(place, "a".repeat(100));
});

test("RFC 27 rules 5 and 7: a name that is not there is refused, and its place is given", () => {
  for (const name of ["nothing", "toString", "-astring", "customer.name", "cost.currency", "score", 1, null]) {
    assert.deepEqual(refused(about({ select: ["astring", name] })), ["input.invalid", "select[1]"], String(name));
  }
  const names = [
    "nothing",
    "+ainteger",
    "--ainteger",
    "-",
    "",
    "customer.nothing",
    "xustomer.number",
    "customer.",
    "nothing.number",
  ];
  for (const name of [
    ...names,
    "customer.parent.number",
    "message.ticket.sent",
    "devices.number",
    "toString",
    1,
    null,
  ]) {
    assert.deepEqual(refused(about({ sort: ["id", name] })), ["input.invalid", "sort[1]"], String(name));
  }
});

test("RFC 27 rule 8: which types have an order", () => {
  const names = [...sortable.map((type) => `a${type}`), "priority", "visit", "status", "csat.score"];
  for (const name of [...names, "id", "version", "createdAt", "updatedAt", "customer.number", "customer.id"]) {
    assert.equal(good(about({ sort: [`-${name}`] })).sort[0]?.name, name);
  }
  const without = ["body", "cost", "cost.currency", "shift", "photo", "customer", "devices", "createdBy", "updatedBy"];
  for (const name of [...without, "customer.notes", "customer.parent", "customer.createdBy"]) {
    assert.deepEqual(refused(about({ sort: [name] })), ["input.invalid", "sort[0]"], name);
  }
});

test("RFC 27 rule 7: the same field twice is refused, in one direction and in both", () => {
  for (const again of ["adate", "-adate"]) {
    assert.deepEqual(refused(about({ sort: ["adate", "id", again] })), ["input.invalid", "sort[2]"]);
  }
  assert.deepEqual(refused(about({ sort: ["customer.id", "-customer.id"] })), ["input.invalid", "sort[1]"]);
  assert.equal(good(about({ sort: ["id", "customer.id"] })).sort.length, 2);
});

test("RFC 27 rules 7, 9 and 10: each limit, and one above it", () => {
  const four = ["id", "adate", "atime", "version"];
  const limits: [good: object, tooLarge: object, place: string, limit: object][] = [
    [{ limit: 200 }, { limit: 201 }, "limit", { most: 200, found: 201 }],
    [{ sort: four.slice(1) }, { sort: four }, "sort", { most: 3, found: 4 }],
    [{ offset: 9975 }, { offset: 9976 }, "offset", { most: 10_000, found: 10_001 }],
    [{ offset: 9900, limit: 100 }, { offset: 9900, limit: 101 }, "offset", { most: 10_000, found: 10_001 }],
    [
      { where: { and: times(100, urgent) } },
      { where: { and: times(101, urgent) } },
      "where.and[100]",
      { most: 100, found: 101 },
    ],
  ];
  for (const [allowed, tooLarge, place, limit] of limits) {
    good(about(allowed));
    const outcome = about(tooLarge);
    assert.deepEqual(refused(outcome), ["data.query_too_large", place]);
    assert.deepEqual(outcome.ok ? [] : outcome.faults[0]?.limit, limit);
  }
});

test("RFC 27 rule 9: after and offset exclude each other", () => {
  assert.deepEqual(refused(about({ after: "a", offset: 0 })), ["input.invalid", "offset"]);
});

test("S-050: all faults come at once, and a wrong form comes before what is too large", () => {
  assert.deepEqual(refused(about({ strong: 1, sort: ["body"], where: { and: [{ ...urgent, op: "lt" }, 1] } })), [
    ...["input.invalid", "where.and[0].op", "where.and[1]", "sort[0]", "strong"],
  ]);
  const tooLarge = { limit: 201, where: { and: times(101, urgent) } };
  assert.deepEqual(refused(about(tooLarge)), ["data.query_too_large", "where.and[100]", "limit"]);
  assert.deepEqual(refused(about({ ...tooLarge, count: 1 })), ["input.invalid", "where.and[100]", "limit", "count"]);
  // Without the collection, what does not depend on it is still checked.
  assert.deepEqual(refused(read({ from: "no", limit: 0, sort: 1 })), ["input.invalid", "from", "sort", "limit"]);
});

test("RFC 21 rule 10: at most 20 faults are named, and whether there are more", () => {
  const select = (count: number) => about({ select: times(count, "nothing") });
  for (const [count, more] of [
    [20, false],
    [21, true],
  ] as const) {
    const outcome = select(count);
    assert.deepEqual(outcome.ok ? [] : [outcome.faults.length, outcome.more], [20, more]);
  }
  // 20 faults in `where`, and more of them there.
  const outcome = about({ where: { and: times(21, 1) } });
  assert.deepEqual(outcome.ok ? [] : [outcome.faults.length, outcome.more], [20, true]);
});

test("S-050: more than 20 lists that are too long are still only too large", () => {
  const list = { field: "ainteger", op: "in", value: times(1001, 1) };
  const outcome = about({ where: { and: times(21, list) } });
  assert.equal(refused(outcome)[0], "data.query_too_large");
  assert.deepEqual(outcome.ok ? [] : [outcome.faults.length, outcome.more], [20, true]);
  assert.equal(refused(about({ where: { and: times(21, list) }, sort: [1] }))[0], "input.invalid");
});

test("RFC 27 rule 7: of a very long sort, only the first wrong names are looked up", () => {
  let looks = 0;
  const watched = {
    ...model,
    get collections() {
      looks += 1;
      return model.collections;
    },
  };
  assert.equal(refused(readQuestion(watched, { from: "ticket", sort: times(10_000, "no") }))[0], "input.invalid");
  assert.ok(looks < 1000, `The model was read ${looks} times.`);
});

test("S-050.1: whoever may not read the collection can be told that first", () => {
  assert.deepEqual(about({ limit: 0 }).collection, ref("col_ticket"));
  assert.equal(read({ from: "no" }).collection, undefined);
});

test("RFC 27 rule 6: what comes along has a question of its own, with fewer keys", () => {
  const message = { where: { field: "sent", op: "isEmpty" }, select: ["sent"], sort: ["-sent"], limit: 5 };
  const include = { customer: { select: ["name"], include: { "ticket.customer": {} } }, "message.ticket": message };
  const [customer, messages] = good(about({ include })).include;
  assert.deepEqual(customer, {
    ...{ name: "customer", relation: { to: ref("fld_customer") }, isSingle: true },
    question: {
      ...{ collection: ref("col_customer"), select: [ref("fld_name")], sort: [], limit: 25 },
      include: [
        {
          ...{ name: "ticket.customer", isSingle: false },
          relation: { from: pointing("ticket", "customer") },
          question: { collection: ref("col_ticket"), include: [], sort: [], limit: 25 },
        },
      ],
    },
  });
  assert.deepEqual(messages?.question.limit, 5);
  assert.deepEqual(messages?.relation, { from: pointing("message", "ticket") });
  for (const key of ["from", "after", "offset", "count", "strong"]) {
    const place = `include["message.ticket"].${key}`;
    assert.deepEqual(refused(about({ include: { "message.ticket": { [key]: 1 } } })), ["input.invalid", place]);
  }
  for (const [key, value] of Object.entries(message).filter(([name]) => name !== "select")) {
    assert.deepEqual(refused(about({ include: { customer: { [key]: value } } })), [
      "input.invalid",
      `include.customer.${key}`,
    ]);
  }
  for (const name of ["nothing", "toString", "astring", "devices", "message"]) {
    assert.deepEqual(refused(about({ include: { [name]: {} } })), ["input.invalid", `include.${name}`]);
  }
  assert.deepEqual(refused(about({ include: { customer: true } })), ["input.invalid", "include.customer"]);
});

test("RFC 27 rule 6: three levels come along, and a fourth is too large, however deep it goes on", () => {
  const deep = (levels: number): object => {
    let question = {};
    for (let level = 0; level < levels; level += 1) {
      question = { include: { parent: question } };
    }
    return { from: "customer", ...question };
  };
  good(read(deep(3)));
  for (const levels of [4, 10_000]) {
    const outcome = read(deep(levels));
    assert.deepEqual(refused(outcome), [
      "data.query_too_large",
      "include.parent.include.parent.include.parent.include",
    ]);
    assert.deepEqual(outcome.ok ? [] : outcome.faults[0]?.limit, { most: 3, found: 4 });
  }
  let where: object = urgent;
  for (let level = 0; level < 10_000; level += 1) {
    where = { not: where };
  }
  assert.equal(refused(about({ where }))[0], "data.query_too_large");
});

test("S-050.1: no fault shows a value, and none names what a related collection has", () => {
  const secret = "s3cret";
  const question = {
    ...{ from: secret, limit: secret, after: { secret }, offset: secret, count: secret, strong: secret },
    ...{ select: [secret], sort: [secret], include: secret },
  };
  assert.doesNotMatch(JSON.stringify([read(question), about({ ...question, from: "ticket" })]), /s3cret/);
  const related = { sort: ["customer.x"], include: { customer: { select: ["x"], include: { x: {} } } } };
  assert.doesNotMatch(JSON.stringify(about(related)), /notes|number|parent/);
  // The same for a condition on what comes along, at each level.
  const conditions = [
    { field: "x", op: "isEmpty" },
    { relation: "x", some: { and: [] } },
    { field: "priority", op: "eq", value: "x" },
    { field: "status", op: "eq", value: "x" },
  ];
  for (const where of conditions) {
    const include = { "ticket.customer": { where } };
    for (const outcome of [read({ from: "customer", include }), about({ include: { customer: { include } } })]) {
      assert.equal(refused(outcome).length, 2);
      assert.doesNotMatch(JSON.stringify(outcome), /astring|csat|message\.ticket|low|opened/);
    }
  }
  assert.match(JSON.stringify(about({ where: conditions[0] })), /astring/);
});
