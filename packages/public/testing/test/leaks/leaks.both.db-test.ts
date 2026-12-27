// The leak test finds each way in which a plugin can tell one workspace what another one has.
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { test } from "node:test";
import { databasesOfTheKit } from "../support/relay.ts";
import { check, deskWith, foundIn, linesOf } from "./support/desk.ts";
import { forSome, helpers, inDatabase, inMemory, samples } from "./support/leaky-actions.ts";

test("(S) a leak through a variable, through the database, and one that only somebody hears are all found, each at its place", async () => {
  const leaky = [...inMemory, ...inDatabase, ...forSome];
  const files = {
    "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
      export const agent = defineRole("agent", { grants: [
        allow("ticket.tellsMember"), allow("ticket.create"), allow("ticket.read"),
      ] });`,
  };
  const report = await check(await deskWith({ helpers, samples, files, actions: leaky.map(([, { code }]) => code) }));
  const found = new Set(foundIn(report).map((one) => one.join(" ")));
  const missed = leaky.filter(([name, { at }]) => !found.has(`leak.found ${name} ${at}`)).map(([name]) => name);
  assert.deepEqual([missed, report.untested, report.result], [[], [], "failed"]);
  // The actions that the framework makes by itself tell nothing.
  const names = new Set(leaky.map(([name]) => name));
  assert.deepEqual(
    foundIn(report).filter(([, name = ""]) => !names.has(String(name))),
    [],
  );
  const text = linesOf(report);
  assert.ok(text.includes("  ticket.closes changes what Birch has, when the system asks in Acme."), text.join("\n"));
  // Whose value it is stands in place of each value. No ID, and nothing that a sample saved.
  assert.ok(text.includes('  Sent: { "ticket": [of Birch] }'), text.join("\n"));
  assert.doesNotMatch(JSON.stringify(report), /[0-9a-f]{8}-[0-9a-f]{4}-/);
  assert.deepEqual(await databasesOfTheKit(), []);
});
