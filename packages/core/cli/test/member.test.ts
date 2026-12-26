// In which workspace a new member goes, from the list of all.
import assert from "node:assert/strict";
import { test } from "node:test";
import { commands } from "../src/commands/commands.ts";
import { workspaceIn } from "../src/commands/member.ts";

test("(S) for a workspace on another server, the command gives no ID, so nobody is added in the wrong place", () => {
  const row = { id: "019b0000-0000-7000-8000-0000000000aa", name: "acme", state: "active", epoch: 1 } as const;
  const problem = {
    code: "workspace.unavailable",
    where: [],
    message: 'The workspace "acme" lies on the server "eu-2", and this release knows only one server.',
    fix: "run this with a newer release of the app.",
  };
  for (const wanted of [undefined, row.id, "acme"]) {
    assert.deepEqual(workspaceIn([{ ...row, placement: "eu-2" }], wanted), { problem });
    assert.deepEqual(workspaceIn([row], wanted), { id: row.id });
  }
  for (const [workspaces, command] of [
    ["one", / start"/u],
    ["many", / workspace create acme"/u],
  ] as const) {
    const found = workspaceIn([], undefined, workspaces);
    assert.match(("problem" in found && found.problem.fix) || "", command);
  }
});

test("(S) RFC 26 rule 38: no command acts for a member yet, and the first one needs a row that production refuses it", () => {
  assert.deepEqual(
    commands.filter(({ options }) => "as" in options).map(({ name }) => name),
    [],
  );
});
