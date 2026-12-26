// Whoever signs in and was never a member becomes one with the role that the operator named, on a server (RFC 45 rules 42 to
// 50).
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { addLocalRow, type Session } from "@unpublished/database";
import { addMember } from "../../src/members.ts";
import { noTimes } from "../support/no-schedules.ts";
import { ana, ben, type Desk, engine, ofAna, people } from "./support/people.ts";

const acme = "019b0000-0000-7000-8000-0000000000aa";
const eve = "eve@example.com";
const next = "the next password of somebody";
const comingIn = { role: "customer", workspace: async () => acme };
const known = ["customer", "lead"];

/** `server` names a role for whoever signs in, and `before` is the same app from before that. */
async function desk(t: TestContext) {
  const before = await people(t);
  await addLocalRow(before.database, acme, noTimes);
  const server = await before.open(undefined, { comingIn });
  const set = (table: string, values: object) =>
    before.database.transaction(acme, ({ build, run }) =>
      run(build.updateTable(table).set(values).where("workspace_id", "=", acme)),
    );
  return { ...before, before, server, set, saved: () => before.database.read(acme, savedIn) };
}
async function savedIn({ build, rows }: Session) {
  const own = (table: string) => build.selectFrom(table).where("workspace_id", "=", acme);
  const members = await rows(own("sys_member").select(["id", "user_id", "name", "state", "version"]).orderBy("id"), {
    ...{ id: "id", user_id: "id", name: "text", state: "text", version: "integer" },
  });
  const roles = await rows(own("sys_member_role").select(["member_id", "role"]).orderBy("member_id"), {
    ...{ member_id: "id", role: "text" },
  });
  const commits = await rows(own("sys_commit").select(["action", "cause", "member", "parts"]), {
    ...{ action: "text", cause: "text", member: "id", parts: "json" },
  });
  const changes = await rows(own("sys_change").select(["record", "kind", "version"]), {
    ...{ record: "id", kind: "text", version: "integer" },
  });
  const values = await rows(own("sys_change_values").select("values"), { values: "json" });
  const plain = { members, roles, commits, changes, values };
  return JSON.parse(JSON.stringify(plain, (_, one: unknown) => (typeof one === "bigint" ? Number(one) : one)));
}

async function linkFor(ask: Desk["askToSignUp"] | Desk["askForNewPassword"], address: string): Promise<string> {
  const outcome = await ask(address);
  assert.ok(outcome.ok && outcome.mail !== undefined && "link" in outcome.mail, JSON.stringify(outcome));
  return outcome.mail.link;
}
const nobody = { members: [], roles: [], commits: [], changes: [], values: [] };

test(`${engine}: each way to sign in makes a member with this role alone, once, and the history says that nobody let them in`, async (t) => {
  const { before, server, saved, anaId, benId } = await desk(t);
  // Without the setting, and for whoever does not get in.
  assert.ok((await before.signIn(ana, ofAna)).ok);
  const link = await linkFor(server.askToSignUp, eve);
  const forBen = await linkFor(server.askForNewPassword, ben);
  assert.equal((await server.signIn(ana, "a wrong password")).ok, false);
  assert.equal((await server.finish("x".repeat(43), next)).ok, false);
  assert.deepEqual(await saved(), nobody);

  const eves = await server.finish(link, next);
  assert.ok(eves.ok);
  for (const outcome of [await server.signIn(ana, ofAna), await server.finish(forBen, next)]) {
    assert.ok(outcome.ok, JSON.stringify(outcome));
  }
  const after = await saved();
  const users = [eves.user, anaId, benId];
  const of = (user: string) => after.members.find((one: { user_id: string }) => one.user_id === user);
  assert.equal(after.members.length, 3);
  for (const user of users) {
    const { id, ...member } = of(user);
    assert.deepEqual(member, { user_id: user, name: null, state: "active", version: 1 });
    assert.deepEqual(
      after.roles.filter((one: { member_id: string }) => one.member_id === id),
      [{ member_id: id, role: "customer" }],
    );
    assert.deepEqual(
      after.changes.filter((one: { record: string }) => one.record === id),
      [{ record: id, kind: "create", version: 1 }],
    );
  }
  const commit = { action: "core.role.give", cause: "sign_up", member: null, parts: [{ name: "core.role.give" }] };
  assert.deepEqual(after.commits, [commit, commit, commit]);
  // The entry has the role, and says nothing about the account behind the member.
  const history = JSON.stringify([after.commits, after.changes, after.values]);
  assert.equal(history.match(/"core\.roles":/gu)?.length, 3);
  assert.ok(![...users, ana, ben, eve].some((one) => history.includes(one)), history);
  // Once more, also after the operator named another role: they are there, and keep theirs.
  const later = await before.open(undefined, { comingIn: { ...comingIn, role: "lead" } });
  for (const one of [server, later]) {
    assert.ok((await one.signIn(ana, ofAna)).ok);
  }
  assert.deepEqual(await saved(), after);
});

test(`${engine}: (S) whoever has a row stays as they are: suspended, removed, or without a role`, async (t) => {
  const { server, saved, set, database, anaId, benId } = await desk(t);
  for (const user of [anaId, benId]) {
    await addMember(database, acme, { user, roles: [], known });
  }
  for (const state of ["suspended", "removed", "active"]) {
    await set("sys_member", { state });
    const before = await saved();
    assert.ok((await server.signIn(ana, ofAna)).ok);
    assert.ok((await server.finish(await linkFor(server.askForNewPassword, ben), next)).ok);
    assert.deepEqual(await saved(), before, state);
  }
  // A workspace that is suspended lets in nobody new, but a member signs in as before.
  await set("sys_workspace", { state: "suspended" });
  const before = await saved();
  assert.ok((await server.signIn(ana, ofAna)).ok);
  assert.deepEqual(await saved(), before);
});

test(`${engine}: two browsers at the same moment make one member, also while roles change, and both are signed in`, async (t) => {
  const { server, saved, database, tables } = await desk(t);
  for (let round = 0; round < 50; round += 1) {
    const address = `person-${round}@example.com`;
    const user = await tables.transaction(async (rows) => {
      const id = await rows.addUser(address);
      await rows.setPassword(id, (await rows.userByAddress(ana))?.passwordHash ?? "");
      return id;
    });
    const [one, two] = await Promise.all([
      server.signIn(address, ofAna),
      server.signIn(address, ofAna),
      addMember(database, acme, { roles: ["lead"], known }),
    ]);
    assert.ok(one.ok && two.ok && one.user === user && two.user === user, String(round));
  }
  const { members, roles, commits } = await saved();
  assert.deepEqual([members.length, roles.length, commits.length], [100, 100, 100]);
  assert.equal(members.filter((one: { user_id: string | null }) => one.user_id !== null).length, 50);
});

test(`${engine}: (S) the member and the sign-in are saved together or not at all, and the link still counts`, async (t) => {
  const { open, server, saved, set } = await desk(t);
  const broken = new Error("broken after the member");
  const breaking = await open(undefined, {
    comingIn,
    between: (rows) => ({
      ...rows,
      inWorkspace: (workspace, work) =>
        rows.inWorkspace(workspace, async (session) => {
          await work(session);
          throw broken;
        }),
    }),
  });
  const link = await linkFor(server.askToSignUp, eve);
  await assert.rejects(breaking.finish(link, next), broken);
  await assert.rejects(breaking.signIn(ana, ofAna), broken);
  assert.deepEqual(await saved(), nobody);
  // Nobody gets into a workspace that is closed, and nobody is signed in without being a member.
  await set("sys_workspace", { state: "suspended" });
  await assert.rejects(server.finish(link, next), { code: "workspace.unavailable" });
  assert.equal((await server.signIn(eve, next)).ok, false, "she is no user yet");
  assert.deepEqual(await saved(), nobody);

  await set("sys_workspace", { state: "active" });
  assert.ok((await server.finish(link, next)).ok);
  assert.equal((await saved()).members.length, 1);
});
