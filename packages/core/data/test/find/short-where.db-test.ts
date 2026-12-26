// A condition in the short form, `{ status: "opened" }`: every method of the code takes it, and finds the same records.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import {
  both,
  type Comparison,
  empty,
  gte,
  lt,
  Money,
  now,
  oneOf,
  type RecordValues,
  startOf,
  today,
} from "@unpublished/contracts";
import { stored } from "@unpublished/database";
import type { Field } from "@unpublished/schema";
// From the source: the mark of a page is made with a key of the module.
import { makeRecordStore } from "../../src/run/run.ts";
import { engine } from "../support/database.ts";
import {
  accessFor,
  acme,
  ana,
  app,
  collection,
  desk,
  free,
  idOf,
  member,
  model,
  numbersOf,
  readsOf,
} from "./support/desk.ts";

const kim = { kind: "member", member: ana } as const;
const is = (field: string, value: unknown) => ({ field, op: "eq", value });

async function collectionsFor(t: TestContext, own = model) {
  const roles = {
    all: own.collections.map(({ name, fields }) =>
      readsOf(
        name,
        fields.map((one) => one.name),
      ),
    ),
  };
  const { database, tables, saveIn } = await desk(t, roles, { foreignKeys: false, model: own });
  const options = { model: own, tables, access: accessFor(roles, own), catalog: [] };
  /** What code reads on this day. */
  const on = (day: string) =>
    makeRecordStore(database, { ...options, now: () => new Date(`${day}T10:00:00Z`) }).read(acme, [member("all")], kim);
  return { saveIn, on };
}

test(`${engine}: each method finds the same with the same condition, and as much as with the long form`, async (t) => {
  const { saveIn, on } = await collectionsFor(t);
  const [red, blue] = [idOf(501), idOf(502)];
  await saveIn(
    acme,
    [
      [501, { name: "Red" }],
      [502, { name: "Blue" }],
    ],
    "customer",
  );
  await saveIn(acme, [
    [1, { title: "a", customer_id: red, fee_amount: "5", fee_currency: "EUR" }],
    [2, { title: "b", customer_id: red, fee_amount: "7", fee_currency: "EUR" }],
    [3, { title: "c", customer_id: blue }],
  ]);
  const { find, each, findOne, exists, count, sum } = on("2026-12-23")("ticket");
  const cases: readonly [short: RecordValues, long: object, numbers: readonly number[], fees: string][] = [
    [
      { customer: red, title: lt("b") },
      { and: [is("customer", red), { field: "title", op: "lt", value: "b" }] },
      [1],
      "5.0000",
    ],
    [
      { status: "opened", fee: empty() },
      { and: [is("status", "opened"), { field: "fee", op: "isEmpty" }] },
      [3],
      "0.0000",
    ],
    [{ title: oneOf(["a", "b"]) }, { or: [is("title", "a"), is("title", "b")] }, [1, 2], "12.0000"],
    [
      { fee: lt({ amount: "6", currency: "EUR" }) },
      { field: "fee", op: "lt", value: { amount: "6", currency: "EUR" } },
      [1],
      "5.0000",
    ],
    [{ createdAt: lt(startOf("month")) }, { field: "createdAt", op: "lt", value: { startOf: "month" } }, [], "0.0000"],
    [{ title: "nobody" }, { not: { not: is("title", "nobody") } }, [], "0.0000"],
  ];
  for (const [index, [where, long, numbers, amount]] of cases.entries()) {
    const found = {
      find: numbersOf((await find({ where, sort: ["title"] })).records),
      each: numbersOf(await Array.fromAsync(each({ where, sort: ["title"] }))),
      long: numbersOf((await find({ where: long, sort: ["title"] })).records),
      findOne: (await findOne(where))?.id,
      exists: await exists(where),
      count: await count(where),
      sum: await sum("fee", where, { currency: "EUR" }),
    };
    assert.deepEqual(
      found,
      {
        ...{ find: numbers, each: numbers, long: numbers },
        findOne: numbers[0] === undefined ? undefined : idOf(numbers[0]),
        ...{ exists: numbers.length > 0, count: numbers.length, sum: { amount, currency: "EUR" } },
      },
      `case ${index}`,
    );
  }
});

test(`${engine}: (S) the mark of a page is good for its own condition alone, also if two look the same as JSON`, async (t) => {
  const visit = collection("visit", [
    { ...app("fld_title"), name: "title", type: "string", max: 20, ...free },
    { ...app("fld_day"), name: "day", type: "date", ...free },
    { ...app("fld_fee"), name: "fee", type: "money", required: false },
  ]);
  const { saveIn, on } = await collectionsFor(t, { ...model, collections: [visit] });
  await saveIn(
    acme,
    ["a", "b", "c"].map((title, index) => [
      index + 1,
      {
        title,
        day: "2026-11-05",
        fee_amount: "5",
        fee_currency: "EUR",
        created_at: stored("datetime", "2026-11-05T10:00:00Z"),
      },
    ]),
    "visit",
  );
  const { find } = on("2026-12-23")("visit");
  const refused = { code: "data.page_mark_invalid" };
  const euros = (amount: string) => Money.from({ amount, currency: "EUR" });
  const pairs: readonly [field: string, one: Comparison<string | Money>, other: Comparison<string | Money>][] = [
    ["title", lt("m"), lt("n")],
    ["title", both(gte("a"), lt("m")), both(gte("a"), lt("n"))],
    ["title", oneOf(["a", "b", "c"]), oneOf(["a", "b", "c", "d"])],
    ["day", lt(today()), lt(today(-7))],
    ["createdAt", lt(now()), lt(startOf("day"))],
    ["fee", lt(euros("6")), lt(euros("7"))],
  ];
  for (const [index, [field, one, other]] of pairs.entries()) {
    const question = { sort: ["title"], limit: 1 };
    assert.equal(JSON.stringify(one), JSON.stringify(other));
    const { next: after = "" } = await find({ ...question, where: { [field]: one } });
    assert.deepEqual(numbersOf((await find({ ...question, where: { [field]: one }, after })).records), [2], `${index}`);
    await assert.rejects(find({ ...question, where: { [field]: other }, after }), refused, `${index}`);
  }

  // The long form, written as the short one is translated, is the same question. So is the short one a day later.
  const question = { sort: ["title"], limit: 1, where: { day: lt(today()) } };
  const { next: after = "" } = await find(question);
  const long = { and: [{ field: "day", op: "lt", value: { today: 0 } }] };
  assert.deepEqual(numbersOf((await find({ ...question, where: long, after })).records), [2]);
  assert.deepEqual(numbersOf((await on("2026-12-24")("visit").find({ ...question, after })).records), [2]);
});

test(`${engine}: a field can have the name of a word of the long form`, async (t) => {
  const text = (name: string): Field => ({ ...app(`fld_${name}`), name, type: "string", max: 20, ...free });
  const words = ["and", "not", "field", "relation", "some"];
  const odd = [collection("odd", words.map(text)), collection("rule", [text("field"), text("op")])];
  const { saveIn, on } = await collectionsFor(t, { ...model, collections: odd });
  const named = (value: string) => Object.fromEntries(words.map((name) => [`${name}`, value]));
  await saveIn(
    acme,
    [
      [1, named("x")],
      [2, named("y")],
    ],
    "odd",
  );
  await saveIn(
    acme,
    [
      [1, { field: "op", op: "eq" }],
      [2, { field: "a", op: "b" }],
    ],
    "rule",
  );
  const read = on("2026-12-23");
  for (const name of words) {
    assert.deepEqual(numbersOf((await read("odd").find({ where: { [name]: "x" } })).records), [1], name);
  }
  assert.deepEqual(numbersOf((await read("odd").find({ where: { relation: "x", some: "x" } })).records), [1]);
  // Both words together are the long form, also where two fields have their names. `count` has only the short one.
  const both = { field: "op", op: "eq", value: "b" };
  assert.deepEqual(numbersOf((await read("rule").find({ where: both })).records), [2]);
  assert.equal(await read("rule").count({ field: "op", op: "eq" }), 1);
});
