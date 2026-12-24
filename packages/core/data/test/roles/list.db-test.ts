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

test(`${engine}: 201 members are 200 and then one, each with who gave the role and when`, async (t) => {
  const { fill, ask } = await open(t);
  const members = Array.from({ length: 201 }, (_, index) => idOf(index + 1));
  // The first one comes from the command line.
  const given = members.map((id, index): Given => (index === 0 ? [id, "lister"] : [id, "agent", ana]));
  await fill(acme, members, given);
  await fill(
    birch,
    [ana, idOf(500)],
    [
      [ana, "owner"],
      [idOf(500), "agent"],
    ],
  );
  const first = await ask("lister");
  assert.deepEqual(first.roles, given.slice(0, 200).map(shown));
  assert.ok(first.roles[0] && !("givenBy" in first.roles[0]));
  assert.ok(first.next);
  // Nothing of Birch is on either page (S).
  assert.deepEqual(await ask("lister", { after: first.next }), { roles: given.slice(200).map(shown) });
  assert.deepEqual((await ask("owner")).roles.length, 200);
});

test(`${engine}: a page can end between two roles of a member, and 200 are one page`, async (t) => {
  const { fill, ask } = await open(t);
  const members = Array.from({ length: 200 }, (_, index) => idOf(index + 1));
  const last = members.at(-1) ?? assert.fail();
  const given: Given[] = [...members.map((id): Given => [id, "agent", ana]), [last, "gone: a", ana]];
  await fill(acme, members, given);
  const first = await ask("lister");
  const second = await ask("lister", { after: first.next ?? assert.fail() });
  assert.deepEqual([...first.roles, ...second.roles], given.map(shown));
  assert.deepEqual([first.roles.length, second.next], [200, undefined]);
  const rest = await ask("lister", { after: `${ana}:agent` });
  assert.deepEqual([rest.roles.length, rest.next], [200, undefined]);
});

test(`${engine}: of one member, also of one who is not active or has no role`, async (t) => {
  const { fill, ask } = await open(t);
  const cleo = idOf(3);
  const ofBen: Given[] = [
    [ben, "agent", ana],
    [ben, "gone", ana],
  ];
  await fill(acme, [ana, ben, cleo], [[ana, "lister"], ...ofBen]);
  assert.deepEqual(await ask("lister", { member: ben }), { roles: ofBen.map(shown) });
  assert.deepEqual(await ask("lister", { member: cleo }), { roles: [] });
  for (const member of [nobody, "no ID", ""]) {
    await assert.rejects(ask("lister", { member }), refusedWith("data.not_found"), member);
  }
});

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

test(`${engine}: a mark that no page gave is refused`, async (t) => {
  const { fill, ask } = await open(t);
  await fill(acme, [ana], [[ana, "lister"]]);
  for (const after of ["", "wrong", "no ID:agent", ana, `${ana}:`, `${ana}:a\0`]) {
    await assert.rejects(ask("lister", { after }), refusedWith("data.page_mark_invalid"), JSON.stringify(after));
  }
  assert.deepEqual(await ask("lister", { after: `${nobody}:agent` }), { roles: [] });
});
