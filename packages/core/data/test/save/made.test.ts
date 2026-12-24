// RFC 24 rule 29: what "the same content" is. Its form stands in saved rows, so a change of it needs the next number.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import type { RecordValues } from "@unpublished/contracts";
import { contentOf } from "../../src/save/content.ts";
import { contentHash } from "../../src/save/made.ts";
import { idOf, model } from "./support/desk.ts";

const id = idOf(1);
function hashFor(name: string, given: RecordValues): string {
  const collection = model.collections.find((one) => one.name === name) ?? assert.fail(name);
  return contentHash(collection, id, given, contentOf(collection, given).filled);
}
const sha256 = (text: string) => `sha256:${createHash("sha256").update(text).digest("hex")}`;

test("the hash is that of the collection, the ID and what was given, by the IDs of the fields", () => {
  const plain = `["app.col_ticket","${id}",{"app.fld_team":null,"app.fld_title":"Help"}]`;
  assert.equal(hashFor("ticket", { title: "Help", team: null, id }), sha256(plain));
});

test("a value counts in the form in which it is saved, and one that was not given does not count", () => {
  assert.equal(hashFor("sample", { rate: "12.5" }), hashFor("sample", { rate: "12.50" }));
  const task = { title: "Call", customer: idOf(2) };
  assert.equal(hashFor("task", { ...task, helper: { unavailable: true } }), hashFor("task", task));
  assert.notEqual(hashFor("task", { ...task, helper: null }), hashFor("task", task));
  assert.notEqual(hashFor("ticket", { title: "Help", priority: "normal" }), hashFor("ticket", { title: "Help" }));
});
