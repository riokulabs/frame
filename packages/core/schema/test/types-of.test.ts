import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeSchema, readSchema, typesOf } from "@unpublished/schema";
import { model } from "./fixtures/helpdesk-model.ts";
import { appWith, customer, ticket } from "./support/schema-folders.ts";

const textWith = (
  ...lines: string[]
) => `// Written from the schema files. Do not edit it: the next start writes it again.
import "@unpublished/sdk";
declare module "@unpublished/sdk" {
  interface Registry {
${lines.map((line) => `    ${line}\n`).join("")}  }
}
`;

async function textOf(files: Record<string, string>) {
  const read = await readSchema(appWith(files));
  assert.ok(read.ok);
  const merged = mergeSchema(read.version, []);
  assert.ok(merged.ok);
  return typesOf(merged.model);
}

test("RFC 46 rules 6 and 7: the text has each collection, that of a plugin and `core.member` too, by name", () => {
  const text = textWith(
    ...['"attachment": unknown;', '"core.member": unknown;', '"csat.survey": unknown;', '"customer": unknown;'],
    ...['"message": unknown;', '"note": unknown;', '"plan": unknown;', '"post": unknown;'],
    ...['"scan": unknown;', '"team": unknown;', '"thread": unknown;', '"ticket": unknown;'],
  );
  assert.equal(typesOf(model), text);
  const turned = { ...model, collections: [...model.collections].reverse() };
  assert.equal(typesOf(turned), text);
});

test("RFC 46 rule 7: the names of the files and their order change nothing", async () => {
  const [one, two] = [JSON.stringify(customer), JSON.stringify(ticket)];
  const text = textWith('"core.member": unknown;', '"customer": unknown;', '"ticket": unknown;');
  assert.equal(await textOf({ "schema/a.json": one, "schema/b.json": two }), text);
  assert.equal(await textOf({ "schema/a.json": two, "schema/b.json": one }), text);
});

test("RFC 46 rule 6: an app without a collection has `core.member`", async () => {
  assert.equal(await textOf({}), textWith('"core.member": unknown;'));
});

test("RFC 46 rule 7: no name can end its text and become code", () => {
  const name = 'a": 1 } } evil(); /*\n';
  const [first] = model.collections;
  assert.ok(first);
  const text = typesOf({ ...model, collections: [{ ...first, name }], core: [] });
  assert.equal(text, textWith(String.raw`"a\": 1 } } evil(); /*\n": unknown;`));
});
