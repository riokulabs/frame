import assert from "node:assert/strict";
import { test } from "node:test";
import { inWords } from "@unpublished/kernel";

const problem = { code: "schema.unknown_key", message: "One line.\nAnother one.", fix: "take it out." };
const placeOf = (...where: Parameters<typeof inWords>[0]["where"]) =>
  /^ {2}Where: (.*)\n/mu.exec(inWords({ ...problem, where }))?.[1];

test("a problem is printed with its code, its text, its places and the way to fix it", () => {
  assert.equal(
    inWords({ ...problem, where: ["app.config.json", { file: "schema/ticket.json", place: "fields[2]" }] }),
    "error schema.unknown_key\n  One line.\n  Another one.\n" +
      "  Where: app.config.json, schema/ticket.json: fields[2]\n  Fix: take it out.\n",
  );
});

test("a place of a schema file has each part that it knows", () => {
  assert.equal(
    placeOf({ plugin: "@acme/csat", file: "schema/survey.json", place: "name" }),
    "@acme/csat: schema/survey.json: name",
  );
  assert.equal(placeOf({ file: "schema/ticket.json" }), "schema/ticket.json");
  assert.equal(placeOf({ plugin: "@acme/csat" }), "@acme/csat");
  assert.equal(placeOf({ file: "schema/ticket.json", place: "" }), "schema/ticket.json"); // The whole file.
});

test("a problem without a place has no line for it", () => {
  assert.equal(placeOf(), undefined);
  assert.equal(placeOf({}), undefined);
});
