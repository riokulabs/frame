// RFC 38 rule 24: whoever may know can ask who has which role, 200 at a time. Everybody else hears of themselves alone.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Asker, Principal } from "@unpublished/access";
import { allow } from "@unpublished/contracts";
import { type Session, stored } from "@unpublished/database";
import { listRolesWith } from "../../src/roles/roles.ts";
import { makeRecordStore } from "../../src/run/run.ts";
import { DataError } from "../../src/save/save.ts";
import { accessFor, acme, birch, idOf, model } from "../find/support/desk.ts";
import { databaseFor, engine } from "../support/database.ts";

const access = accessFor({ lister: [allow("core.role.list")], agent: [allow("core.member.read")] });
const [ana, ben, nobody] = [idOf(1), idOf(2), idOf(999)];
const givenAt = "2026-12-23T10:00:00.123Z";
type Given = readonly [member: string, role: string, givenBy?: string];

async function save({ build, run, workspaceId }: Session, members: readonly string[], given: readonly Given[]) {
  const at = stored("datetime", givenAt);
  const own = { workspace_id: workspaceId, version: 1, edit_version: 1, created_at: at, updated_at: at };
  const rows = members.map((id) => ({ ...own, id, kind: "person", state: id === ben ? "suspended" : "active" }));
  await run(build.insertInto("sys_member").values(rows));
  const roles = given.map(([member, role, by = null]) => ({
    ...{ workspace_id: workspaceId, member_id: member, role, given_by: by, given_at: at },
  }));
  await run(build.insertInto("sys_member_role").values(roles));
}

async function open(t: TestContext) {
  const { database, tables } = await databaseFor(t, model);
  const places = makeRecordStore(database, { model, tables, access, catalog: [] });
  const list = listRolesWith(access);
  const as = (role: string | undefined, member = ana): readonly Principal[] => [
    { kind: "member", member, roles: role === undefined ? [] : [role] },
  ];
  const mine: Asker = { kind: "member", member: ana };
  return {
    fill: (workspace: string, members: readonly string[], given: readonly Given[]) =>
      database.transaction(workspace, (session) => save(session, members, given)),
    /** Ana asks. */
    ask: (
      role: string | undefined,
      question: { member?: string; after?: string } = {},
      { asker = mine, readers = as(role) }: { asker?: Asker; readers?: readonly Principal[] } = {},
    ) => places.at(acme, (at) => list(at, readers, { asker, ...question })),
  };
}
const shown = ([member, role, givenBy]: Given) => ({ member, role, givenAt, ...(givenBy && { givenBy }) });
const refusedWith = (code: string) => (error: unknown) => {
  assert.ok(error instanceof DataError, String(error));
  assert.equal(error.code, code);
  return true;
};

test(`${engine}: (S) without the right: oneself, and another member is like an ID of nobody`, async (t) => {
  const { fill, ask } = await open(t);
  const theirs = idOf(4);
  const ofAna: Given = [ana, "agent", ben];
  await fill(acme, [ana, ben], [ofAna, [ben, "lister"]]);
  await fill(birch, [theirs], [[theirs, "agent"]]);
  assert.deepEqual(await ask("agent", { member: ana }), { roles: [shown(ofAna)] });
  assert.deepEqual(await ask(undefined, { member: ana }), { roles: [shown(ofAna)] });
  await assert.rejects(ask("agent"), refusedWith("access.denied"));

  const answers = new Set<string>();
  for (const member of [nobody, ben, theirs, "no ID"]) {
    for (const after of [undefined, `${ana}:agent`, "wrong"]) {
      const question = { member, ...(after !== undefined && { after }) };
      const error = await ask("agent", question).catch((thrown: unknown) => thrown);
      assert.ok(refusedWith("data.not_found")(error));
      const { name, message, code, fields, current } = error as DataError;
      answers.add(JSON.stringify({ name, message, code, fields, current, own: Object.keys(error as object) }));
    }
  }
  assert.equal(answers.size, 1);
});

test(`${engine}: (S) each of the readers needs the right, and nobody gets nothing`, async (t) => {
  const { fill, ask } = await open(t);
  await fill(acme, [ana], [[ana, "lister"]]);
  const reader = (role: string): Principal => ({ kind: "member", member: ana, roles: [role] });
  await assert.rejects(ask("", {}, { readers: [reader("lister"), reader("agent")] }), refusedWith("access.denied"));
  // Whoever is not active any more has no principal.
  await assert.rejects(ask("", {}, { readers: [] }), refusedWith("access.denied"));
  await assert.rejects(ask("", { member: ana }, { readers: [] }), refusedWith("data.not_found"));
  const agent: Asker = { kind: "agent", agents: [idOf(7)], member: ana };
  await assert.rejects(ask("agent", { member: ana }, { asker: agent }), refusedWith("data.not_found"));
  const token: Asker = { kind: "token", token: idOf(8), member: ana, scope: "everything" };
  assert.equal((await ask("agent", { member: ana }, { asker: token })).roles.length, 1);
});
