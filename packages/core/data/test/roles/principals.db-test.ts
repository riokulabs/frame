// A request has the roles that its member has now (RFC 38 rules 2, 3 and 5 to 8).
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { inspect } from "node:util";
import type { Asker } from "@unpublished/access";
import { type Database, openDatabase, type Session, stored, tryAgain } from "@unpublished/database";
import { roleStore } from "../../src/roles/roles.ts";
import { makeRecordStore, sessionOf } from "../../src/run/run.ts";
import type { At, Attempt } from "../../src/save/save.ts";
import { accessFor, acme, birch, idOf, model, reads } from "../find/support/desk.ts";
import { databaseFor, engine } from "../support/database.ts";
import { breakable } from "../support/line.ts";

const [ana, ben, anaInBirch, user, otherUser] = [idOf(1), idOf(2), idOf(3), idOf(11), idOf(12)];
const moment = stored("datetime", "2026-12-23T10:00:00Z");
const asks = (member: string): Asker => ({ kind: "member", member });
const has = (member: string, ...roles: string[]) => [{ kind: "member", member, roles }];

const rolesIn = (at: At, member: string) => roleStore.principalsOf(at, asks(member));
const never = new AbortController().signal;

async function addMember(
  session: Session,
  id: string,
  more: { user?: string; state?: string } = {},
  ...roles: string[]
) {
  const { build, workspaceId } = session;
  const times = { created_at: moment, updated_at: moment };
  await session.run(
    build.insertInto("sys_member").values({
      ...{ workspace_id: workspaceId, id, version: 1, edit_version: 1, ...times, kind: "person" },
      ...{ user_id: more.user ?? null, state: more.state ?? "active" },
    }),
  );
  for (const role of roles) {
    await give(session, id, role);
  }
}
const give = ({ build, run, workspaceId }: Session, member: string, role: string) =>
  run(
    build
      .insertInto("sys_member_role")
      .values({ workspace_id: workspaceId, member_id: member, role, given_at: moment }),
  );
const take = ({ build, run, workspaceId }: Session, member: string, role: string) =>
  run(
    build
      .deleteFrom("sys_member_role")
      .where("workspace_id", "=", workspaceId)
      .where("member_id", "=", member)
      .where("role", "=", role),
  );

/** Asks each time anew, as one request after the other does. */
async function open(t: TestContext) {
  const { database, options, tables } = await databaseFor(t, model);
  const placesOf = (of: Database) => makeRecordStore(of, { model, tables, access: accessFor({}), catalog: [] });
  const places = placesOf(database);
  /** A second one, because a call inside the function of another one needs its own. */
  const another = async () => {
    const other = await openDatabase(options);
    t.after(() => other.close(AbortSignal.timeout(2000)));
    return other;
  };
  return {
    ...{ database, options, places, placesOf, another },
    roles: (member: string, workspace = acme) => places.at(workspace, (at) => rolesIn(at, member)),
    asked: (asker: Asker) => places.at(acme, (at) => roleStore.principalsOf(at, asker)),
    member: (of: string, workspace = acme) =>
      places.at(workspace, async (at) => (await roleStore.memberOf(at, of))?.member),
  };
}

test(`${engine}: RFC 38 rules 5 and 8: an active member is one principal with exactly their roles`, async (t) => {
  const { database, roles, member } = await open(t);
  await database.transaction(acme, async (session) => {
    await addMember(session, ana, { user }, "lead", "agent");
    await addMember(session, ben);
  });
  assert.deepEqual(await roles(ana), has(ana, "agent", "lead"));
  // The rules for every member can hold for Ben, so he is not the same as nobody.
  assert.deepEqual(await roles(ben), has(ben));
  assert.deepEqual(await roles(idOf(9)), []);
  assert.deepEqual([await member(user), await member(otherUser)], [ana, undefined]);
});

test(`${engine}: (S) RFC 38 rules 5 and 8: a role counts only in the workspace where it was given`, async (t) => {
  const { database, roles, member } = await open(t);
  await database.transaction(acme, (session) => addMember(session, ana, { user }, "agent"));
  await database.transaction(birch, async (session) => {
    await addMember(session, anaInBirch, { user }, "owner");
    // The same ID as in Acme, which nothing forbids.
    await addMember(session, ana, { user: otherUser }, "lead");
  });
  assert.deepEqual([await roles(ana), await roles(ana, birch)], [has(ana, "agent"), has(ana, "lead")]);
  assert.deepEqual([await roles(anaInBirch), await roles(anaInBirch, birch)], [[], has(anaInBirch, "owner")]);
  assert.deepEqual([await member(user), await member(user, birch)], [ana, anaInBirch]);
  assert.deepEqual([await member(otherUser), await member(otherUser, birch)], [undefined, ana]);
});

test(`${engine}: (S) RFC 38 rule 5: a role that was taken away is gone for the next request and the next try`, async (t) => {
  const { database, roles, places, another } = await open(t);
  await database.transaction(acme, (session) => addMember(session, ana, {}, "agent", "lead"));
  assert.deepEqual(await roles(ana), has(ana, "agent", "lead"));
  await database.transaction(acme, (session) => take(session, ana, "lead"));
  assert.deepEqual(await roles(ana), has(ana, "agent"));

  const other = await another();
  const seen: unknown[] = [];
  const work = async ({ at }: Attempt) => {
    seen.push(await rolesIn(at, ana));
    if (seen.length === 1) {
      await other.transaction(acme, (session) => take(session, ana, "agent"));
      throw tryAgain();
    }
  };
  await places.attempt(acme, work, never);
  assert.deepEqual(seen, [has(ana, "agent"), has(ana)]);
});

test(`${engine}: RFC 38 rule 5: it reads in the transaction that it gets`, async (t) => {
  const { database, roles, places, placesOf, another } = await open(t);
  await database.transaction(acme, (session) => addMember(session, ana));
  const outside = placesOf(await another());
  const work = async ({ at }: Attempt) => {
    await give(sessionOf(at), ana, "agent");
    const seen = [await rolesIn(at, ana), await outside.at(acme, (place) => rolesIn(place, ana))];
    assert.deepEqual(seen, [has(ana, "agent"), has(ana)]);
  };
  await places.attempt(acme, work, never);
  assert.deepEqual(await roles(ana), has(ana, "agent"));
});

test(`${engine}: (S) RFC 38 rules 6 and 8: only the state "active" gives something`, async (t) => {
  const { database, roles, member } = await open(t);
  const states = ["invited", "suspended", "removed", "inactive", "Active", "active ", ""];
  for (const [index, state] of states.entries()) {
    const [id, of] = [idOf(100 + index), idOf(200 + index)];
    await database.transaction(acme, (session) => addMember(session, id, { user: of, state }, "agent"));
    assert.deepEqual([await roles(id), await member(of)], [[], undefined], JSON.stringify(state));
  }
});

test(`${engine}: RFC 38 rule 3: names of roles are compared exactly, and one that is gone gives no right`, async (t) => {
  const { database, roles, places } = await open(t);
  await database.transaction(acme, (session) => addMember(session, ana, {}, "agent", "Agent"));
  assert.deepEqual(await roles(ana), has(ana, "Agent", "agent"));
  await database.transaction(acme, (session) => take(session, ana, "Agent"));

  const found = await places.at(acme, (at) => rolesIn(at, ana));
  const isDenied = (app: Parameters<typeof accessFor>[0]) => accessFor(app).ruleOf(found, "ticket.read").never;
  assert.deepEqual([isDenied({ lead: [reads(["title"])] }), isDenied({ agent: [reads(["title"])] })], [true, false]);
});

test(`${engine}: RFC 38 rule 7: a system role is alone, and agents, services and a token that is not there get nothing`, async (t) => {
  const { database, asked } = await open(t);
  await database.transaction(acme, (session) => addMember(session, ana, {}, "agent"));
  assert.deepEqual(await asked({ kind: "system", role: "sla.system" }), [{ kind: "system", roles: ["sla.system"] }]);
  for (const asker of [
    { kind: "token", token: ana, member: ana, scope: "everything" },
    { kind: "agent", agents: [ana], member: ana },
    { kind: "service", service: ana, token: ana },
  ] as const) {
    assert.deepEqual(await asked(asker), [], asker.kind);
  }
  // It may not pass for its member, and nobody could tell whether it was stopped.
  const withoutId = { kind: "token", member: ana, scope: "everything" } as unknown as Asker;
  await assert.rejects(asked(withoutId), { name: "TypeError", message: /has no ID of a token/ });
});

test(`${engine}: (S) S-052.2: a server that is gone is an error, and never an empty answer`, async (t) => {
  const { database, options, placesOf } = await open(t);
  await database.transaction(acme, (session) => addMember(session, ana, { user }, "agent"));
  const questions: readonly [ask: (at: At) => Promise<unknown>, answer: unknown][] = [
    [(at) => rolesIn(at, ana), has(ana, "agent")],
    [(at) => roleStore.memberOf(at, user), has(ana, "agent")[0]],
  ];
  for (const [ask, answer] of questions) {
    const line = await breakable(t, options);
    const far = placesOf(line.database);
    assert.deepEqual(await far.at(acme, ask), answer);
    await assert.rejects(
      far.at(acme, async (at) => {
        line.cut();
        // The question itself fails, and not only the whole read around it.
        await assert.rejects(ask(at), isSilent);
      }),
      isSilent,
    );
    // Now nobody can connect at all.
    await assert.rejects(far.at(acme, ask), isSilent);
  }
});

function isSilent(error: Error & { code?: string }): true {
  assert.equal(error.code, "database.unavailable");
  const text = inspect(error, { depth: 9 });
  assert.deepEqual(
    [ana, user, acme, "127.0.0.1"].filter((secret) => text.includes(secret)),
    [],
  );
  return true;
}

test(`${engine}: (S) of 60 who are looked up at once, only those who lost something have nothing`, async (t) => {
  const { database, places, asked } = await open(t);
  const members = Array.from({ length: 50 }, (_, index) => idOf(100 + index));
  const tokenOf = (index: number) => idOf(300 + index);
  await database.transaction(acme, async (session) => {
    for (const [index, id] of members.entries()) {
      await addMember(session, id, { user: idOf(500 + index) }, `role${index}`, "all");
    }
    for (const index of [0, 1, 2, 3, 4, 5]) {
      const { build, workspaceId } = session;
      const [name, scope] = ["shop", "read"];
      await session.run(
        build.insertInto("sys_token").values({
          ...{ workspace_id: workspaceId, id: tokenOf(index), version: 1, member_id: members[index], name, scope },
          ...{ days: 90, made_at: moment, ends_at: moment, stopped_at: index === 2 ? moment : null, stopped_by: null },
        }),
      );
    }
    const set = (state: string, index: number) =>
      session.run(
        session.build
          .updateTable("sys_member")
          .set({ state })
          .where("workspace_id", "=", acme)
          .where("id", "=", members[index]),
      );
    await set("suspended", 7);
    await set("suspended", 3);
    await take(session, members[8] ?? "", "role8");
    await take(session, members[8] ?? "", "all");
  });
  const byToken = (token: number, member = token): Asker => ({
    ...{ kind: "token", token: tokenOf(token), member: members[member] ?? "", scope: "read", secret: idOf(9) },
  });
  const askers: readonly Asker[] = [
    ...members.map(asks),
    ...[byToken(0), byToken(1), byToken(2), byToken(3), byToken(4, 5), byToken(5)],
    ...[asks(idOf(99)), { kind: "system", role: "nightly" } as const, asks(members[0] ?? "")],
  ];
  const own = (index: number) => has(members[index] ?? "", "all", `role${index}`);
  const expected = [
    ...members.map((id, index) => (index === 7 || index === 3 ? [] : index === 8 ? has(id) : own(index))),
    // A token that was stopped, one whose member is suspended, and one that belongs to somebody else.
    ...[own(0), own(1), [], [], [], own(5)],
    ...[[], [{ kind: "system", roles: ["nightly"] }], own(0)],
  ];
  assert.deepEqual(await places.at(acme, (at) => roleStore.principalsOfEach(at, askers)), expected);
  for (const [index, asker] of askers.entries()) {
    assert.deepEqual(await asked(asker), expected[index]);
  }
  const users = [idOf(501), idOf(507), idOf(999), idOf(500)];
  const found = await places.at(acme, (at) => roleStore.membersOf(at, users));
  assert.deepEqual([...found].toSorted(), [
    [idOf(500), own(0)[0]],
    [idOf(501), own(1)[0]],
  ]);
});
