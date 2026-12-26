// What a plugin keeps in a variable, another workspace hears (S-024.2, RFC 33 rules 37 to 42).
import assert from "node:assert/strict";
import { test } from "node:test";
import { databasesOfTheKit } from "../support/relay.ts";
import { check, deskWith, foundIn, linesOf } from "./support/desk.ts";
import { helpers, inMemory } from "./support/leaky-actions.ts";

const expected = (leaky: ReadonlyMap<string, { readonly at: string }>) =>
  [...leaky].map(([name, { at }]) => ["leak.found", name, at]).sort(([, a = ""], [, b = ""]) => (a < b ? -1 : 1));

test("(S) S-024.2: a title, a count, a sum, an order and the names of all workspaces are found, each at its place", async () => {
  const report = await check(await deskWith({ helpers, actions: [...inMemory.values()].map(({ code }) => code) }));
  // The kept title is one that was not there before, and later another one.
  const later = ["leak.found", "ticket.tellsTitle", "output.said"];
  assert.deepEqual(foundIn(report), [...expected(inMemory), later]);
  assert.equal(report.result, "failed");
  assert.deepEqual(report.untested, []);
  const { collections, relations, actions } = report.tried;
  // Those of the collection are asked too: to create a ticket, to change, to delete and to restore one.
  assert.deepEqual([collections, relations, actions], [1, 0, inMemory.size + 4]);
  // Whose value it is stands in place of each value.
  assert.ok(linesOf(report).includes('  Sent: { "word": [of Acme] }'), linesOf(report).join("\n"));
  assert.deepEqual(await databasesOfTheKit(), []);
});
