import assert from "node:assert/strict";
import { test } from "node:test";
import { inWords, waitingInWords, warningInWords } from "@unpublished/kernel";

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

test("a warning says that it is one", () => {
  assert.equal(
    warningInWords({ ...problem, where: ["schemas"] }),
    "warning schema.unknown_key\n  One line.\n  Another one.\n  Where: schemas\n  Fix: take it out.\n",
  );
});

test("RFC 20 rule 40: what may pass by itself has the word waiting", () => {
  assert.equal(
    waitingInWords({ ...problem, where: ["schemas"] }),
    "waiting schema.unknown_key\n  One line.\n  Another one.\n  Where: schemas\n  Fix: take it out.\n",
  );
});

test("no part of a problem starts a line, changes a color or turns the text around", () => {
  const odd = "a\nb\r\u001b[31m\u2028\u202e\u{e0041}é";
  const safe = "a\\u000ab\\u000d\\u001b[31m\\u2028\\u202e\\udb40\\udc41é";
  assert.equal(
    inWords({ code: odd, message: odd, where: [odd, { plugin: odd, file: odd, place: odd }], fix: odd }),
    `error ${safe}\n  ${safe.replace("\\u000a", "\n  ")}\n  Where: ${safe}, ${safe}: ${safe}: ${safe}\n  Fix: ${safe}\n`,
  );
});
