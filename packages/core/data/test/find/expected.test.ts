// What a refused question says would have been right, as a person reads it (RFC 27 rules 1 and 5 to 9).
import assert from "node:assert/strict";
import { test } from "node:test";
import { namesIn } from "../../src/find/names.ts";
import { readQuestion } from "../../src/find/read-question.ts";
import { model } from "./support/helpdesk.ts";

/** Each fault as its place and its text. */
function faults(question: object, from = "ticket"): string[][] {
  const outcome = readQuestion(model, { from, ...question });
  return outcome.ok ? [] : outcome.faults.map(({ field: place = "", message }) => [place, message]);
}
const direction = 'With "-" in front for the opposite direction.';
const ordered = 'Expected: one of these: "number", "id", "version", "createdAt", "updatedAt".';
const fields =
  'Expected: one of these: "name", "number", "notes", "parent", "id", "version", "createdAt", "createdBy", ' +
  '"updatedAt", "updatedBy".';
const elsewhere =
  "One that leads here from another collection is written as the name of that collection, a dot and its field.";
const leaveOut = "Without a value, leave the key out.";

test("RFC 27 rules 7 and 8: sort says which fields have an order, and why one has none", () => {
  const unknown = `${ordered} ${direction} A field of a related record is written as the relation, a dot and the field.`;
  for (const name of ["nmae", "name desc", "", 1, "ticket.customer.adate"]) {
    assert.deepEqual(faults({ sort: [name] }, "customer"), [["sort[0]", unknown]]);
  }
  for (const name of ["notes", "-notes"]) {
    assert.deepEqual(faults({ sort: [name] }, "customer"), [
      ["sort[0]", `"notes" is a text, and has no order. ${ordered}`],
    ]);
  }
  const kinds: [name: string, kind: string][] = [
    ["cost", "an amount"],
    ["shift", "a period"],
    ["photo", "a file"],
    ["customer", "a relation"],
    ["devices", "a relation"],
    ["createdBy", "a relation"],
  ];
  for (const [name, kind] of kinds) {
    const [fault] = faults({ sort: [name] });
    assert.ok(fault?.[1]?.startsWith(`"${name}" is ${kind}, and has no order. Expected: one of these: `), fault?.[1]);
  }
  const related = 'Expected: after "customer.", a field of the related collection that has an order.';
  assert.deepEqual(faults({ sort: ["customer.notes"] }), [["sort[0]", related]]);
});

test("RFC 27 rules 5 and 6: select and include say what there is, but not which other collections lead here", () => {
  assert.deepEqual(faults({ select: ["nmae"] }, "customer"), [["select[0]", fields]]);
  assert.deepEqual(faults({ include: { nothing: {} } }, "customer"), [
    ["include.nothing", `Expected: one of these: "parent". ${elsewhere}`],
  ]);
  const none = "Expected: a relation. This collection has none of its own, and one that leads here from another";
  assert.deepEqual(faults({ include: { nothing: {} } }, "core.member"), [
    ["include.nothing", `${none} is written as the name of that collection, a dot and its field.`],
  ]);
});

test("RFC 27 rules 1 and 6: a key that is not there says which there are, at each place", () => {
  const is = "There is no such key here. Expected: one of these:";
  const several = '"where", "select", "include", "sort", "limit"';
  const all = `"from", ${several}, "after", "offset", "count", "strong"`;
  assert.deepEqual(faults({ filter: 1 }), [["filter", `${is} ${all}.`]]);
  assert.deepEqual(faults({ include: { customer: { limit: 1 }, "message.ticket": { count: 1 } } }), [
    ["include.customer.limit", `${is} "select", "include".`],
    ['include["message.ticket"].count', `${is} ${several}.`],
  ]);
});

test("RFC 27 rule 9: limit says both of its ends, and null says to leave the key out", () => {
  assert.deepEqual(faults({ limit: 0 }), [["limit", "Expected: a whole number from 1 to 200."]]);
  assert.deepEqual(faults({ limit: null }), [["limit", `Expected: a whole number from 1 to 200. ${leaveOut}`]]);
  for (const key of ["where", "select", "include", "sort", "after", "offset", "count", "strong"]) {
    const [fault, ...others] = faults({ [key]: null });
    assert.deepEqual([fault?.[0], fault?.[1]?.endsWith(`. ${leaveOut}`), others], [key, true, []]);
  }
});

test("RFC 27 rule 1: a place shows where a name with a dot or a space begins and ends", () => {
  const places = (question: object) => faults(question).map(([place]) => place);
  assert.deepEqual(places({ " limit": 5 }), ['[" limit"]']);
  assert.deepEqual(places({ include: { "message.ticket": { sort: ["x"] } } }), ['include["message.ticket"].sort[0]']);
});

test("S-050.1: about a related collection, each text says so and gives no name", () => {
  const customer = { select: ["x"], include: { x: {}, parent: { select: ["name.x"] } } };
  assert.deepEqual(faults({ include: { customer } }), [
    ["include.customer.select[0]", "Expected: a field of the related collection."],
    ["include.customer.include.x", "Expected: a relation of the related collection."],
    ["include.customer.include.parent.select[0]", "Expected: a field of the related collection."],
  ]);
  const [fault] = faults({ include: { "message.ticket": { sort: ["ticket"] } } });
  assert.equal(fault?.[1], `Expected: a field of the related collection that has an order. ${direction}`);
});

test("RFC 21 rule 10: a list of 20 names is whole, and a longer one says how many are left", () => {
  const listed = (count: number) => {
    const many = Array.from({ length: count - 6 }, (_, at) => ({
      owner: "app",
      id: `f${at}`,
      name: `f${at}`,
      type: "date",
    }));
    const collections = model.collections.map((one) => (one.name === "message" ? { ...one, fields: many } : one));
    const outcome = readQuestion({ ...model, collections } as typeof model, { from: "message", select: ["x"] });
    return outcome.ok ? "" : String(outcome.faults[0]?.message);
  };
  assert.match(listed(20), /"updatedAt", "updatedBy"\.$/);
  assert.match(listed(23), /"f16", "id", "version", "createdAt" and 3 more\.$/);
});

test("S-050.1: no text shows what was sent, and none names what a related collection has", () => {
  const mark = "s3cret";
  const inside = {
    select: [mark],
    sort: [mark],
    include: { x: {} },
    where: { field: mark, op: "isEmpty" },
    limit: mark,
  };
  const questions: object[] = [
    { select: [mark, `customer.${mark}`], sort: [mark, `customer.${mark}`, `-${mark}`] },
    { limit: mark, after: { mark }, offset: mark, count: mark, strong: mark },
    { include: { "message.ticket": inside, customer: { select: [mark] } } },
    ...[mark, { field: mark, op: "eq", value: mark }, { field: "adate", op: mark, value: mark }].map((where) => ({
      where,
    })),
    { where: { field: `customer.${mark}`, op: "eq", value: mark } },
    { where: { relation: mark, some: { and: [] } } },
    { where: { field: "adate", op: "eq", value: mark } },
    { where: { field: "adate", value: mark } },
  ];
  for (const question of questions) {
    const texts = faults(question).map(([, message]) => message);
    assert.ok(texts.length > 0, JSON.stringify(question));
    // The fields of the customer and of the message, and the relation that leads here from the message.
    assert.doesNotMatch(texts.join("\n"), /s3cret|"name"|"number"|"notes"|"parent"|"sent"|message/);
  }
});

/** How often a question with more mistakes than are named reads the fields of a collection, when `ticket` has more. */
function readsOf(question: object, more = 0): number {
  let reads = 0;
  const added = Array.from({ length: more }, (_, at) => ({ owner: "app", id: `m${at}`, name: `m${at}`, type: "date" }));
  const collections = model.collections.map((one) => ({
    ...one,
    get fields() {
      reads += 1;
      return one.name === "ticket" ? [...one.fields, ...added] : one.fields;
    },
  }));
  const outcome = readQuestion({ ...model, collections } as typeof model, { from: "ticket", ...question });
  assert.ok(!outcome.ok && outcome.more && outcome.faults.length === 20, JSON.stringify(outcome).slice(0, 200));
  return reads;
}

test("RFC 27 rule 1: neither a long list of mistakes nor a large collection makes a refusal slow", () => {
  for (const collection of model.collections) {
    assert.equal(namesIn(collection), namesIn(collection), "put together once");
  }
  const many = (length: number) => Array.from({ length }, (_, at) => `x${at}`);
  const asKeys = (length: number) => Object.fromEntries(many(length).map((name) => [name, {}]));
  const wrong = [
    (length: number) => ({ select: many(length) }),
    (length: number) => ({ sort: many(length) }),
    // It is there, and has no order.
    (length: number) => ({ sort: many(length).fill("body") }),
    (length: number) => ({ sort: many(length).map((name) => `customer.${name}`) }),
    (length: number) => ({ include: asKeys(length) }),
    (length: number) => ({ include: { customer: { select: many(length) } } }),
    asKeys,
  ];
  for (const [index, question] of wrong.entries()) {
    const reads = readsOf(question(21));
    assert.equal(readsOf(question(3_000)), reads, `${index}, a long list`);
    assert.equal(readsOf(question(21), 100), reads, `${index}, a large collection`);
  }
});

test("RFC 27 rule 17: nobody sorts by a string yet, in no place and over no relation", () => {
  for (const name of ["astring", "-astring", "customer.name", "csat.label"]) {
    for (const place of [0, 1, 2]) {
      const sort = ["adate", "id"].toSpliced(place, 0, name);
      assert.deepEqual(
        faults({ sort }).map(([at]) => at),
        [`sort[${place}]`],
        sort.join(),
      );
    }
  }
});
