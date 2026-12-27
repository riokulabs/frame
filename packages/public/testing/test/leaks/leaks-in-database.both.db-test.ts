// What a plugin asks the database for by itself, and what it changes there (S-024.2, RFC 33 rules 37 to 42).
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { test } from "node:test";
import { databasesOfTheKit } from "../support/relay.ts";
import { check, deskWith, foundIn, linesOf } from "./support/desk.ts";
import { helpers, inDatabase, samples } from "./support/leaky-actions.ts";

const expected = (leaky: ReadonlyMap<string, { readonly at: string }>) =>
  [...leaky].map(([name, { at }]) => ["leak.found", name, at]).sort(([, a = ""], [, b = ""]) => (a < b ? -1 : 1));

test("(S) S-024.2: an ID and a text that Birch has, a ticket of Birch that is closed and its history are found", async () => {
  const actions = [...inDatabase.values()].map(({ code }) => code);
  const report = await check(await deskWith({ helpers, samples, actions }));
  assert.deepEqual(foundIn(report), expected(inDatabase));
  const text = linesOf(report);
  assert.ok(text.includes("  ticket.closes changes what Birch has, when the system asks in Acme."), text.join("\n"));
  assert.ok(text.includes('  Sent: { "ticket": [of Birch] }'));
  // No ID, and nothing that a sample saved.
  assert.doesNotMatch(JSON.stringify(report), /[0-9a-f]{8}-[0-9a-f]{4}-/);
  assert.deepEqual(await databasesOfTheKit(), []);
});
