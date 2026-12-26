// Which requests are made of an action, and what counts as a change of rows (RFC 33 rules 31, 39, 40 and 44).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { CatalogAction, CatalogField } from "@unpublished/contracts";
import { isSteady } from "../../src/again.ts";
import { asItIs, changesOf } from "../../src/leaks/requests.ts";
import { changedPlaces } from "../../src/leaks/rows.ts";

const field = (type: CatalogField["type"], settings: CatalogField["settings"] = {}): CatalogField => ({
  ...{ type, settings, required: false, nullable: false, notEmpty: false },
});
const action = (name: string, source: CatalogAction["source"], input: CatalogAction["input"]): CatalogAction => ({
  ...{ name, owner: "app", source, version: 1, summary: "", input, output: {}, takesVersion: false },
  ...{ systemWorkspaceOnly: false, writes: [], creates: [], changes: [], deletes: [], restores: [], rounds: {} },
  ...{ calls: [], emits: [], permissions: [], risk: "low" },
});
const idIn = async (collection: string) => `new ${collection} of Birch`;
const requestsOf = async (of: CatalogAction, own: unknown, other: unknown) =>
  Object.fromEntries(
    await Promise.all(
      [asItIs, ...changesOf(of)].map(async (change) => [change.way, await change.make(own, other, idIn)]),
    ),
  );

const inputs = {
  shop: field("id", { collection: "shop" }),
  tags: field("id", { collection: "tag", many: true }),
  name: field("string"),
  note: field("text"),
  count: field("integer"),
};

test("(S) RFC 33 rule 40: each ID, each text and the whole input of the other one, and to create, an ID that is there", async () => {
  const own = { shop: "a", name: "of Acme", count: 1 };
  const other = { shop: "b", name: "of Birch", note: "note of Birch", count: 2 };
  const create = action("rental.create", "collection", {
    id: field("id", { collection: "rental", new: true }),
    ...inputs,
  });
  assert.deepEqual(await requestsOf(create, own, other), {
    "": { input: own, ofOther: [] },
    "the ID in shop": { input: { ...own, shop: "b" }, ofOther: ["shop"] },
    // Both left it out.
    "the ID in tags": { input: { ...own, tags: ["new tag of Birch"] }, ofOther: ["tags"] },
    "the text in name": { input: { ...own, name: "of Birch" }, ofOther: ["name"] },
    "the text in note": { input: { ...own, note: "note of Birch" }, ofOther: ["note"] },
    // A number can be taken as well as a text. The IDs are the own ones, or nobody would look at the rest.
    "the values": {
      input: { ...own, name: "of Birch", note: "note of Birch", count: 2 },
      ofOther: ["name", "note", "count"],
    },
    "the whole input": { input: other, ofOther: "all" },
    "the ID in id": { input: { ...own, id: "new rental of Birch" }, ofOther: ["id"] },
  });
  const ways = changesOf(action("rental.count", "code", { count: field("integer") })).map(({ way }) => way);
  assert.deepEqual(ways, ["the values", "the whole input"]);
  const used = changesOf(create).flatMap(({ way, isUsed }) => (isUsed ? [way] : []));
  assert.deepEqual(used, ["the text in name", "the text in note", "the values"]);
});

test("RFC 33 rule 44: a relation is counted where a collection has it, and not the record itself", () => {
  const relations = (of: CatalogAction) => changesOf(of).flatMap(({ relation }) => relation ?? []);
  const update = { ...action("rental.update", "collection", { id: field("id"), ...inputs }), target: "id" };
  assert.deepEqual(relations(update), ["rental.shop", "rental.tags"]);
  const create = action("rental.create", "collection", { id: field("id", { collection: "rental", new: true }) });
  assert.deepEqual(relations(create), []);
  assert.deepEqual(relations(action("rental.late", "code", inputs)), []);
});

test("(S) RFC 33 rules 39 and 44: a row that changed is told with its field, and one that came or went with its table", () => {
  const stored = (tickets: Readonly<Record<string, object>>, others: Readonly<Record<string, object>> = {}) =>
    new Map([
      ["ticket", new Map(Object.entries(tickets) as [string, Record<string, unknown>][])],
      ["sys_change", new Map(Object.entries(others) as [string, Record<string, unknown>][])],
    ]);
  const before = stored({ a: { title: "Door", count: 1 }, b: { title: "Lamp", count: 1 } });
  assert.deepEqual(changedPlaces(before, before), []);
  const closed = stored({ a: { title: "Door", count: 2 }, b: { title: "Lamp", count: 1 } });
  assert.deepEqual(changedPlaces(before, closed), ["ticket.count"]);
  assert.deepEqual(changedPlaces(before, stored({ a: { title: "Door", count: 1 } })), ["ticket"]);
  const added = stored({ a: { title: "Door", count: 1 }, b: { title: "Lamp", count: 1 } }, { x: { by: "Acme" } });
  assert.deepEqual(changedPlaces(before, added), ["sys_change"]);
});

test("RFC 33 rule 31: a difference counts when each side gives the same every time", () => {
  const run = { one: { count: 3 }, other: { count: 0 } };
  assert.equal(isSteady([run, { ...run }, { ...run }]), true);
  assert.equal(isSteady([run, run, { one: { count: 4 }, other: { count: 0 } }]), false);
  assert.equal(isSteady([run, run, { one: { count: 3 }, other: undefined }]), false);
});
