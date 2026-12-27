// The warning about a role that may fill in a relation and may not read what it leads to.
import assert from "node:assert/strict";
import { test } from "node:test";
import { allow, defineRole } from "@unpublished/contracts";
import { check } from "./support/desk.ts";

/** Of a role with these grants: the codes with what each is about. */
function warned(...grants: Parameters<typeof defineRole>[1]["grants"]) {
  const outcome = check({ "a.ts agent": defineRole("agent", { grants }) });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.warnings.filter(({ code }) => code === "access.cannot_link");
}

test("a role that may fill in a relation and not read behind it gets a warning, and nobody else does", () => {
  const readsTeams = allow("team.read");
  assert.deepEqual(warned(readsTeams, allow("ticket.update")), [
    {
      code: "access.cannot_link",
      message:
        '"agent" may fill in the lead of a ticket, but may read no record of core.member. So whoever tries it hears that there is no such record.',
      where: ["access/a.ts: agent: grants[1]"],
      fix: 'add `allow("core.member.read", { fields: ["name"] })`, or leave lead out of `fields`.',
    },
  ]);
  assert.deepEqual(warned(readsTeams, allow("ticket.update", { fields: ["title", "team"] })), []);
  const some = allow("team.read", { where: ({ record }) => record.name.eq("Red") });
  assert.deepEqual(warned(some, allow("ticket.create", { fields: ["title", "team"] })), []);
  assert.deepEqual(warned(allow("ticket.read")), []);
});
