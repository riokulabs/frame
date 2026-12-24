// A leak that only somebody hears (S-024.2, RFC 33 rules 41 and 42).
import assert from "node:assert/strict";
import { test } from "node:test";
import { check, deskWith, foundIn, linesOf } from "./support/desk.ts";
import { forSome, helpers } from "./support/leaky-actions.ts";

test("(S) rules 41 and 42: a leak that only a member hears, and one that only Birch has of Acme, are found", async () => {
  const files = {
    "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
      export const agent = defineRole("agent", { grants: [
        allow("ticket.tellsMember"), allow("ticket.create"), allow("ticket.read"),
      ] });`,
  };
  const actions = [...forSome.values()].map(({ code }) => code);
  const report = await check(await deskWith({ helpers, actions, files }));
  assert.deepEqual(foundIn(report), [
    ["leak.found", "ticket.tellsBirch", "output.said"],
    ["leak.found", "ticket.tellsMember", "output.said"],
  ]);
  const text = linesOf(report).join("\n");
  assert.match(text, /tellsBirch answers the system in Birch in another way when Acme has records\./);
  assert.match(text, /tellsMember answers a member with every role in Acme in another way when Birch has records\./);
});
