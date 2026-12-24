// Actions that the leak test could not try (S-024.2, RFC 33 rules 25, 31 and 43).
import assert from "node:assert/strict";
import { test } from "node:test";
import { action, check, deskWith, foundIn } from "./support/desk.ts";

const nothing = "input: {}, output: { said: text() }";

test("rules 31 and 43: an action that always refuses, and one with another answer each time, are untested and no leak", async () => {
  const refuses = action("ticket.refuse", nothing, 'await ctx.data("ticket").get(ctx.newId()); return {};');
  const random = action("ticket.random", nothing, "return { said: String(Math.random()) };");
  const report = await check(await deskWith({ actions: [refuses, random] }));
  assert.equal(report.result, "failed");
  assert.deepEqual(report.untested, [
    { owner: "app", name: "ticket.random", why: "answers differently each time" },
    { owner: "app", name: "ticket.refuse", why: "data.not_found" },
  ]);
  assert.deepEqual(foundIn(report), [
    ["leak.untested", "ticket.random"],
    ["leak.untested", "ticket.refuse"],
  ]);
});
