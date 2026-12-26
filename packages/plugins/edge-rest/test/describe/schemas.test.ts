import assert from "node:assert/strict";
import { test } from "node:test";
import type { CatalogAction, CatalogField, DescribedCollection, DescribedField } from "@unpublished/sdk";
import { inputSchema, outputSchema, recordSchema, type Schema } from "../../src/describe/schemas.ts";
import { fits } from "./support/fits.ts";
import { examples, ids } from "./support/values.ts";

const fieldOf = (type: CatalogField["type"], more: Partial<CatalogField> = {}): CatalogField => ({
  ...{ type, settings: {}, required: false, nullable: false, notEmpty: false },
  ...more,
});
const actionWith = (more: Partial<CatalogAction>): CatalogAction => ({
  ...{ name: "ticket.test", owner: "app", source: "code", version: 1, summary: "Test", input: {}, output: {} },
  ...{ takesVersion: false, systemWorkspaceOnly: false, writes: [], creates: [], changes: [], deletes: [] },
  ...{ restores: [], rounds: {}, calls: [], emits: [], permissions: [], risk: "low" },
  ...more,
});
/** The schema of an input with this one field. */
const inputWith = (field: CatalogField, more: Partial<CatalogAction> = {}) =>
  inputSchema(actionWith({ input: { a: field }, ...more }));
/** Every text in it, also of the parts. */
const textsOf = (schema: Schema): string =>
  JSON.stringify(schema, (key, value) => (key === "pattern" || key === "enum" ? undefined : value));

for (const { type, settings = {}, good, bad, unsaid = [] } of examples) {
  test(`RFC 37 rule 32: an input takes each good ${type} ${JSON.stringify(settings)}, and refuses what it can`, () => {
    const schema = inputWith(fieldOf(type, { settings }));
    for (const value of good) {
      assert.ok(fits(schema, { a: value }), `refused: ${JSON.stringify(value).slice(0, 80)}`);
    }
    for (const value of bad) {
      assert.ok(!fits(schema, { a: value }), `taken: ${JSON.stringify(value).slice(0, 80)}`);
    }
    for (const [value, text] of unsaid) {
      assert.ok(fits(schema, { a: value }), `it can be said by now: ${JSON.stringify(value).slice(0, 80)}`);
      assert.match(textsOf(schema), text);
    }
  });
}

test("only from U+0300 on, a character joins the one before it, so below that the length is certain", () => {
  for (let point = 0; point <= 0x10ffff; point += 1) {
    const [, ...behind] = point >= 0xd800 && point <= 0xdfff ? "" : String.fromCodePoint(point).normalize("NFD");
    for (const one of behind) {
      assert.ok(one >= "\u0300", point.toString(16));
    }
  }
});

test("RFC 14 rules 40 to 42: left out, null and empty, for each kind of field", () => {
  const max = { max: 5 };
  // left out, null, "", "a"
  const cases: [more: Partial<CatalogField>, taken: boolean[]][] = [
    [{}, [true, false, true, true]],
    [{ required: true }, [false, false, true, true]],
    [{ nullable: true }, [true, true, true, true]],
    [{ required: true, notEmpty: true }, [false, false, false, true]],
    [{ required: true, nullable: true }, [false, true, true, true]],
    [{ settings: { ...max, default: "b" } }, [true, false, true, true]],
    [{ settings: { ...max, default: "b" }, nullable: true }, [true, true, true, true]],
    [{ settings: { ...max, default: "b" }, notEmpty: true }, [true, false, false, true]],
  ];
  for (const [more, taken] of cases) {
    const schema = inputWith(fieldOf("string", { settings: max, ...more }));
    const inputs = [{}, { a: null }, { a: "" }, { a: "a" }];
    assert.deepEqual(
      inputs.map((input) => fits(schema, input)),
      taken,
      JSON.stringify(more),
    );
    assert.equal(schema.properties?.a?.default, more.settings?.default);
  }
  const options = inputWith(fieldOf("enum", { settings: { options: ["low"] }, nullable: true }));
  assert.deepEqual(
    [null, "low", "x"].map((a) => fits(options, { a })),
    [true, true, false],
  );
  const fee = inputWith(fieldOf("money", { nullable: true }));
  assert.deepEqual(
    [null, {}].map((a) => fits(fee, { a })),
    [true, false],
  );
});

test("RFC 37 rules 9, 11 and 32: a body has no other field, no target and no version", () => {
  const input = { id: fieldOf("id", { required: true, settings: { target: true } }), a: fieldOf("boolean") };
  const schema = inputSchema(actionWith({ input, target: "id", takesVersion: true }));
  assert.deepEqual(Object.keys(schema.properties ?? {}), ["a", "expectedEditVersion"]);
  assert.equal(schema.required, undefined);
  const taken = [{}, { a: true, expectedEditVersion: 1 }];
  const refused = [
    { id: ids[0] },
    { version: 1 },
    { b: 1 },
    { expectedEditVersion: 0 },
    { expectedEditVersion: "1" },
    [],
  ];
  assert.deepEqual(
    [...taken, ...refused].map((one) => fits(schema, one)),
    [...taken.map(() => true), ...refused.map(() => false)],
  );
  assert.equal(fits(inputSchema(actionWith({})), { expectedEditVersion: 1 }), false);
});

test("RFC 14 rule 13: the body of a new record takes its ID, and the text says what it is good for", () => {
  const schema = inputSchema(
    actionWith({ input: { id: fieldOf("id", { settings: { collection: "tag", new: true } }) } }),
  );
  assert.deepEqual(
    [{}, { id: ids[0] }, { id: null }, { id: { unavailable: true } }].map((one) => fits(schema, one)),
    [true, true, false, false],
  );
  assert.equal(
    schema.properties?.id?.description,
    "The ID of the new record, if you choose it yourself: of version 7. If the request is sent twice with it, one record " +
      "is saved.",
  );
});

test("RFC 14 rules 71 to 73: several links come as a list, and for a record that is there also as a change", () => {
  const field = fieldOf("id", { settings: { collection: "tag", many: true } });
  const [a, b] = ids;
  const lists = [[], [a, b]];
  const changes = [{ add: [a] }, { add: [a], remove: [b] }, { remove: [] }];
  const wrong = [[a, a], ["x"], a, null, {}, { add: a }, { add: [a], move: [b] }];
  const taken = (schema: Schema) => [lists, changes, wrong].map((all) => all.map((one) => fits(schema, { a: one })));
  const [no, yes] = [false, true];
  const allWrong = wrong.map(() => no);
  assert.deepEqual(taken(inputWith(field)), [[yes, yes], [no, no, no], allWrong]);
  const changing = inputWith(field, { target: "id" });
  assert.deepEqual(taken(changing), [[yes, yes], [yes, yes, yes], allWrong]);
  const needed = inputWith({ ...field, notEmpty: true }, { target: "id" });
  assert.deepEqual(taken(needed), [[no, yes], [yes, yes, yes], allWrong]);
  // This one the text has to say.
  assert.ok(fits(changing, { a: { add: [a], remove: [a] } }));
  assert.match(textsOf(changing), /no ID stands in both/);
});

test("RFC 37 rule 34: a value with parts says that it is replaced as a whole", () => {
  for (const type of ["money", "zonedDatetime", "period"] as const) {
    assert.match(inputWith(fieldOf(type)).properties?.a?.description ?? "", /replaced as a whole/);
  }
});

const limits = ["maxLength", "minLength", "maximum", "minimum", "pattern", "enum", "additionalProperties", "minItems"];
const settings = { max: 5, min: 1, precision: 5, scale: 2, options: ["low", "high"], states: ["open", "closed"] };
// Each field is called like its type, with an x in front: `enum` is a word of the schema too.
const all = Object.fromEntries(
  [...new Set(examples.map(({ type }) => type)), "number" as const, "state" as const].map((type) => [
    `x${type}`,
    fieldOf(type, { settings: { ...settings, collection: "tag" }, required: true }),
  ]),
);

test("RFC 37 rules 32 and 33: an answer has no limit, and nothing of an output is certain", () => {
  const schema = outputSchema(actionWith({ output: all }));
  const text = JSON.stringify(schema);
  for (const limit of [...limits, "required"]) {
    assert.ok(!text.includes(`"${limit}"`), limit);
  }
  assert.deepEqual(Object.keys(schema.properties ?? {}), [...Object.keys(all), "hidden"]);
  assert.match(schema.description ?? "", /New fields can come/);
  for (const { type, good } of examples) {
    for (const value of good) {
      assert.ok(fits(schema, { [`x${type}`]: value, new: 1 }), type);
    }
  }
  assert.ok(fits(schema, { hidden: true, xenum: "newer", xstring: "longer than five", xstate: "waiting" }));
  assert.match(schema.properties?.xenum?.description ?? "", /low, high\. Others can come/);
  assert.match(schema.properties?.xstate?.description ?? "", /open, closed\. Others can come/);
  assert.ok(!fits(schema, { xboolean: "true" }));
  assert.deepEqual(Object.keys(outputSchema(actionWith({})).properties ?? {}), ["hidden"]);
});

const inRecord = (field: CatalogField): DescribedField => ({ ...field, personal: false, compares: [], sorts: false });
const ticket: DescribedCollection = {
  ...{ name: "ticket", owner: "app", plural: "tickets" },
  fields: {
    id: inRecord(fieldOf("id", { required: true, settings: { collection: "ticket" } })),
    version: inRecord(fieldOf("integer", { required: true })),
    subject: inRecord(fieldOf("string", { required: true, settings: { max: 5 } })),
    size: inRecord(fieldOf("integer")),
    requester: inRecord(fieldOf("id", { required: true, settings: { collection: "customer" } })),
    lead: inRecord(fieldOf("id", { nullable: true, settings: { collection: "core.member" } })),
    tags: inRecord(fieldOf("id", { settings: { collection: "tag", many: true } })),
  },
  relations: {
    requester: { collection: "customer", single: true },
    lead: { collection: "core.member", single: true },
    tags: { collection: "tag", single: false },
    "message.ticket": { collection: "message", single: false },
  },
};
const schemaOf = (...described: string[]) =>
  recordSchema(ticket, (name) => (described.includes(name) ? `#/components/schemas/${name}` : undefined));

test("RFC 37 rule 33: only id and version of a record are certain, and what can be empty can be null", () => {
  const schema = schemaOf();
  assert.deepEqual(schema.required, ["id", "version"]);
  const least = { id: ids[0], version: 8 };
  const taken = [least, { ...least, size: null, subject: "long text", new: 1, restricted: ["size"] }];
  const refused = [{ id: ids[0] }, { version: 8 }, { ...least, subject: null }, { ...least, version: null }];
  assert.deepEqual(
    [...taken, ...refused].map((one) => fits(schema, one)),
    [true, true, false, false, false, false],
  );
});

test("RFC 37 rule 33: a relation is an ID, not available, or the record that was asked for", () => {
  const { requester, lead, tags, "message.ticket": messages } = schemaOf("customer", "tag", "message").properties ?? {};
  const kinds = (schema: Schema | undefined) =>
    schema?.anyOf?.map(({ $ref, format, type, properties }) => $ref ?? format ?? properties ?? type);
  const none = { unavailable: { const: true } };
  assert.deepEqual(kinds(requester), ["uuid", none, "#/components/schemas/customer"]);
  // The collections of the core have no address, so there is nothing to include.
  assert.deepEqual(kinds(lead), ["uuid", none, "null"]);
  const page = (name: string) => ({
    records: { type: "array", items: { $ref: `#/components/schemas/${name}` } },
    more: { type: "boolean" },
  });
  assert.deepEqual(kinds(tags), ["array", page("tag")]);
  assert.deepEqual(messages, { type: "object", properties: page("message") });
  const closed = schemaOf().properties ?? {};
  assert.deepEqual(kinds(closed.requester), ["uuid", none]);
  assert.equal("message.ticket" in closed, false);
  assert.ok(fits(closed.requester ?? {}, { unavailable: true }) && !fits(closed.requester ?? {}, {}));
  assert.ok(fits(closed.tags ?? {}, [ids[0], { unavailable: true }]));
});
