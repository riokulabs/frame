// What a short condition with "not", a path, "some" or "none" refuses before anything reaches a server.
import assert from "node:assert/strict";
import { test } from "node:test";
import { empty, none, not, oneOf, type RecordValues, some } from "@unpublished/contracts";
import { idOf, member, withoutServer } from "../save/support/desk.ts";

const dataFor = (role: string) => withoutServer({ bearers: [member(role)] }).data;
const read = dataFor("tasker");
const says = (message: string) => (error: unknown) =>
  error instanceof TypeError && error.message.startsWith(message) ? true : assert.fail(String(error));
const forgotten = "Expected: an object with a value for at least one field.";

test("(S) a value that was forgotten throws at each place, and never finds everything", async () => {
  const cases: readonly [collection: string, where: () => object, message: string][] = [
    ["task", () => ({ title: not(undefined) }), "not: undefined is no value."],
    ["task", () => ({ title: not(null) }), "not: null is no value."],
    ["task", () => ({ title: not(oneOf([undefined])) }), "title: expected a text."],
    ["task", () => ({ "customer.name": undefined }), "customer.name is undefined."],
    ["task", () => ({ "customer.name": null }), "customer.name: null is no value"],
    ["customer", () => ({ "task.customer": undefined }), "task.customer: several records can point here."],
    ["customer", () => ({ "task.customer": some(undefined as unknown as object) }), "some: expected an object"],
    ["customer", () => ({ "task.customer": none(null as unknown as object) }), "none: expected an object"],
    ["customer", () => ({ "task.customer": some({}) }), forgotten],
    ["customer", () => ({ "task.customer": none({}) }), forgotten],
    ["customer", () => ({ "task.customer": some({ title: undefined }) }), "title is undefined."],
    ["customer", () => ({ "task.customer": none({ title: null }) }), "title: null is no value"],
    ["customer", () => ({ "task.customer": some({ "customer.name": undefined }) }), "customer.name is undefined."],
  ];
  for (const [index, [collection, where, message]] of cases.entries()) {
    const ask = async (way: "count" | "find") =>
      way === "count" ? read(collection).count(where() as RecordValues) : read(collection).find({ where: where() });
    await assert.rejects(ask("count"), says(message), `${index}`);
    await assert.rejects(ask("find"), TypeError, `${index}`);
  }
});

test("(S) what came in as JSON is no condition at the place of a value", async () => {
  const sent: readonly unknown[] = [
    ...[{ not: "red" }, { op: "ne", value: "x" }, { op: "not", value: "x" }, { quantifier: "none", given: [] }],
    ...[["red"], [], {}, { title: "a" }, { some: { title: "a" } }],
  ];
  for (const value of sent) {
    const json: unknown = JSON.parse(JSON.stringify(value));
    for (const where of [{ title: json }, { "customer.name": json }, { title: not(json) }, { title: oneOf([json]) }]) {
      await assert.rejects(read("task").count(where), TypeError, JSON.stringify(where));
    }
    for (const where of [{ "task.customer": json }, { "task.customer": some({ title: json }) }]) {
      await assert.rejects(read("customer").count(where), TypeError, JSON.stringify(where));
    }
  }
});

test("each word is refused where it cannot stand, and the message says where it can", async () => {
  const cases: readonly [collection: string, where: RecordValues, message: string][] = [
    [
      "task",
      { title: some({ name: "a" }) },
      "title: some stands at a relation from the other side. These do: task.parent.",
    ],
    ["task", { customer: none({ name: "a" }) }, "customer: none stands at a relation from the other side."],
    ["customer", { "task.customer": empty() }, "task.customer: several records can point here. Use some("],
    ["customer", { "task.customer": idOf(1) }, "task.customer: several records can point here. Use some("],
  ];
  for (const [collection, where, message] of cases) {
    await assert.rejects(read(collection).count(where), says(message));
  }
  // A field that is not there is named by its place, as for a question in the long form.
  await assert.rejects(read("task").count({ "customer.nobody": "a" }), { code: "input.invalid" });
  await assert.rejects(read("task").count({ "nobody.name": "a" }), { code: "input.invalid" });
});

test("a path goes over two relations at most, also inside of `some`", async () => {
  const tooLarge = { code: "data.query_too_large" };
  await assert.rejects(read("task").count({ "parent.parent.parent.title": "a" }), tooLarge);
  await assert.rejects(read("task").count({ [`${"parent.".repeat(500)}title`]: "a" }), tooLarge);
  await assert.rejects(read("customer").count({ "task.customer": some({ "parent.parent.title": "a" }) }), tooLarge);
});

test("(S) a path and `some` need the rights of their long form, and are refused in the same way if it has to be certain", async () => {
  const pairs: readonly [role: string, collection: string, short: RecordValues, long: object][] = [
    // Tickets, and no customer.
    [
      "reader",
      "ticket",
      { "customer.name": not("a") },
      { not: { relation: "customer", some: { field: "name", op: "eq", value: "a" } } },
    ],
    [
      "tasker-in-north",
      "customer",
      { "task.customer": some({ title: "a" }) },
      { relation: "task.customer", some: { field: "title", op: "eq", value: "a" } },
    ],
  ];
  for (const [role, collection, short, long] of pairs) {
    for (const options of [undefined, { certain: true }]) {
      const heard = async (where: object) =>
        dataFor(role)(collection)
          .find({ where }, options)
          .then(
            () => assert.fail("It was allowed."),
            (error: Error & { code?: string; fields?: string[] }) => [error.name, error.code, error.fields],
          );
      const refusal = await heard(long);
      assert.deepEqual(await heard(short), refusal);
      assert.notEqual(refusal[0], "AssertionError");
    }
  }
});
