import assert from "node:assert/strict";
import { test } from "node:test";
import type { Model } from "@unpublished/schema";
import { readQuestion } from "../../src/find/read-question.ts";
import { model, ref } from "./support/helpdesk.ts";

const refusalOf = (question: object, of: Model = model) => {
  const outcome = readQuestion(of, question);
  return outcome.ok ? "none" : [outcome.code, ...outcome.faults.map(({ field, limit }) => [field, limit?.found])];
};
const tooMany = (found: number) => ["data.query_too_large", ["include", found]];

test("RFC 27 rule 40: an answer has 10,000 records at most, and all that comes along counts", () => {
  const messages = (limit: number, more: object = {}) => ({ "message.ticket": { limit, ...more } });
  // 200 and 200 times 49. Then 73 and 73 times 136.
  assert.equal(refusalOf({ from: "ticket", limit: 200, include: messages(49) }), "none");
  assert.deepEqual(refusalOf({ from: "ticket", limit: 73, include: messages(136) }), tooMany(10_001));
  // Each of 100 tickets has a customer, and each of these has 99 tickets: 100, 100 and 9,900.
  const customer = (limit: number) => ({ customer: { include: { "ticket.customer": { limit } } } });
  assert.equal(refusalOf({ from: "ticket", limit: 100, include: customer(98) }), "none");
  assert.deepEqual(refusalOf({ from: "ticket", limit: 100, include: customer(99) }), tooMany(10_100));
  // Without a limit it is 25, for each of 25: 25, 625 and 15,625.
  const all = { from: "customer", include: { "ticket.customer": { include: { "message.ticket": {} } } } };
  assert.deepEqual(refusalOf(all), tooMany(16_275));
});

test("RFC 27 rule 40: a limit that is refused itself counts as the highest one", () => {
  const include = { customer: {} };
  assert.deepEqual(refusalOf({ from: "ticket", limit: 1_000_000, include }), [
    "data.query_too_large",
    ["limit", 1_000_000],
  ]);
});

test("(S) RFC 27 rule 40: relations to one record count too, so a wide question of 0.6 MB is refused", () => {
  const [ticket, customer] = model.collections;
  assert.ok(ticket && customer);
  const names = Array.from({ length: 20 }, (_, index) => `parent${index}`);
  const link = customer.fields.find(({ name }) => name === "parent");
  assert.ok(link);
  const fields = [...customer.fields, ...names.map((name) => ({ ...link, ...ref(`fld_${name}`), name }))];
  const wide: Model = { ...model, collections: [ticket, { ...customer, fields }, ...model.collections.slice(2)] };
  const select = ["name", "number", "notes", "parent", "parent1", "parent2"];
  let question: object = { select };
  for (let level = 0; level < 3; level += 1) {
    question = { select, include: Object.fromEntries(names.map((name) => [name, question])) };
  }
  const asked = { from: "customer", limit: 2, ...question };
  assert.ok(JSON.stringify(asked).length > 600_000);
  // For each of the two: itself, 20, 400 and 8,000.
  assert.deepEqual(refusalOf(asked, wide), tooMany(16_842));
});
