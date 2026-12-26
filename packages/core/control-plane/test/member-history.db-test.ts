// The entry for a member whom the operator adds (RFC 38 rule 25, RFC 24 rules 33 to 37).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { type TestContext, test } from "node:test";
import { type Database, raiseAccess, type Session } from "@unpublished/database";
import { type AddMember, addMember, addOrGiveRoles } from "../src/members.ts";
import { engine, openDesk } from "./support/database.ts";

const uuid = (last: string) => `019b0000-0000-7000-8000-${last.padStart(12, "0")}`;
const [acme, birch, ana] = [uuid("aa"), uuid("bb"), uuid("1")];
const now = "2026-01-05T09:00:00.000Z";

async function open(t: TestContext) {
  const { database } = await openDesk(t);
  const add = (given: Partial<AddMember> = {}) =>
    addMember(database, acme, { roles: [], known: ["agent", "lead"], now: new Date(now), ...given });
  /** The rows of the history of a workspace, and the number of its changes of roles. */
  const saved = (workspace = acme) =>
    database.read(workspace, async ({ build, rows }) => {
      const own = (table: string) => build.selectFrom(table).where("workspace_id", "=", workspace);
      const commits = await rows(own("sys_commit").select(["id", "at", "action", "cause", "member", "parts", "form"]), {
        ...{ id: "id", at: "datetime", action: "text", cause: "text", member: "id", parts: "json", form: "integer" },
      });
      const changes = await rows(
        own("sys_change").select(["record", "version", "commit", "collection", "part", "kind", "fields"]),
        {
          ...{ record: "id", version: "integer", commit: "id", collection: "text", part: "integer", kind: "text" },
          fields: "json",
        },
      );
      const values = await rows(own("sys_change_values").select(["record", "version", "at", "values"]), {
        ...{ record: "id", version: "integer", at: "datetime", values: "json" },
      });
      const access = await rows(own("sys_access").select("version"), { version: "integer" });
      const members = await rows(own("sys_member").select(["id", "name", "version"]).orderBy("id"), {
        ...{ id: "id", name: "text", version: "integer" },
      });
      const roles = await rows(own("sys_member_role").select(["member_id", "role"]).orderBy("role"), {
        ...{ member_id: "id", role: "text" },
      });
      return plain({ commits, changes, values, access, members, roles });
    });
  const give = (roles: readonly string[], more: Partial<AddMember> = {}, at = database) =>
    addOrGiveRoles(at, acme, { user: ana, known: ["agent", "lead"], now: new Date(now), ...more, roles });
  return { database, add, give, saved };
}
const plain = <T>(value: T): T =>
  JSON.parse(JSON.stringify(value, (_, one: unknown) => (typeof one === "bigint" ? Number(one) : one)));

type Pair = readonly [{ readonly value: unknown }, { readonly value: unknown }, salt: string];
/** Each field with its old and new value. Fails if a hash does not fit them. */
function proven({ changes, values }: Awaited<ReturnType<Awaited<ReturnType<typeof open>>["saved"]>>) {
  const [change = assert.fail("no entry"), kept = assert.fail("no values")] = [changes[0], values[0]];
  const hashes = change.fields as Record<string, string>;
  const pairs = Object.entries(kept.values as unknown as Record<string, Pair>);
  assert.deepEqual(Object.keys(hashes).sort(), pairs.map(([name]) => name).sort());
  return Object.fromEntries(
    pairs.map(([name, [old, value, salt]]) => {
      assert.match(salt, /^[0-9a-f]{32}$/);
      // One key in each, so this is the plain form.
      const hash = createHash("sha256").update(JSON.stringify([salt, old, value]));
      assert.equal(hashes[name], `sha256:${hash.digest("hex")}`, name);
      return [name, [old.value, value.value]];
    }),
  );
}

test(`${engine}: RFC 38 rule 25: a new member is one entry, with their name and roles, and with nobody who asked`, async (t) => {
  const { add, saved } = await open(t);
  const id = await add({ user: ana, name: "Mu\u0308ller", roles: ["lead", "agent", "lead"], commit: uuid("c1") });
  const all = await saved();
  assert.deepEqual(all.commits, [
    {
      ...{ id: uuid("c1"), at: now, action: "core.role.give", cause: "command", member: null, form: 1 },
      parts: [{ name: "core.role.give" }],
    },
  ]);
  assert.deepEqual(
    all.changes.map(({ fields: _, ...change }) => change),
    [{ record: id, version: 1, commit: uuid("c1"), collection: "core.col_member", part: 0, kind: "create" }],
  );
  // As the column has it, with one sign for the letter.
  assert.deepEqual(proven(all), { "core.fld_name": [null, "M\u00fcller"], "core.roles": [[], ["lead", "agent"]] });
  assert.deepEqual([all.values[0]?.at, all.members], [now, [{ id, name: "M\u00fcller", version: 1 }]]);
  // (S) The user is no field of a member (RFC 50 rule 8).
  const { members: _, ...history } = all;
  assert.ok(!JSON.stringify(history).includes(ana));
  const elsewhere = await saved(birch);
  assert.deepEqual([elsewhere.commits, elsewhere.changes, elsewhere.values], [[], [], []]);
});

test(`${engine}: RFC 38 rule 25: without a name and without roles, there is an entry too`, async (t) => {
  const { add, saved } = await open(t);
  const id = await add();
  const all = await saved();
  assert.deepEqual([all.commits.length, all.changes[0]?.record, all.changes[0]?.kind], [1, id, "create"]);
  assert.deepEqual(proven(all), {});
});

test(`${engine}: (S) RFC 38 rule 25: whoever is a member already gets no entry, no new version and no role`, async (t) => {
  const { add, saved } = await open(t);
  const both = await Promise.all([
    add({ user: ana, name: "Ana", roles: ["agent"] }),
    add({ user: ana, name: "Ana", roles: ["agent"] }),
  ]);
  const before = await saved();
  assert.equal(new Set(both).size, 1);
  assert.deepEqual([before.commits.length, before.changes.length, before.values.length], [1, 1, 1]);
  assert.equal(await add({ user: ana, name: "Anna", roles: ["lead"] }), both[0]);
  assert.deepEqual(await saved(), before);
});

test(`${engine}: (S) RFC 38 rule 25: neither the member without the entry, nor the entry without the member`, async (t) => {
  const { add, saved } = await open(t);
  const id = await add({ name: "Ana", commit: uuid("c1") });
  const before = await saved();
  const taken = { code: "database.unique" };
  await assert.rejects(add({ name: "Ben", roles: ["agent"], commit: uuid("c1") }), taken);
  await assert.rejects(add({ name: "Ben", roles: ["agent"], id }), taken);
  for (const wrong of [{ roles: ["lad"] }, { name: "x".repeat(513) }, { user: "ana@example.com" }]) {
    await assert.rejects(add(wrong), { code: "input.invalid" });
  }
  assert.deepEqual(await saved(), before);
});

test(`${engine}: RFC 38 rule 25: an active member gets the roles that they lack, with one entry, and twice changes nothing`, async (t) => {
  const { add, give, saved } = await open(t);
  const member = await add({ user: ana, name: "Ana", roles: ["agent"] });
  assert.deepEqual(await give(["owner", "agent"], { name: "Anna" }), {
    ...{ member, added: false, held: ["agent", "owner"] },
    given: ["owner"],
  });
  const after = await saved();
  assert.deepEqual(after.members, [{ id: member, name: "Ana", version: 2 }]);
  assert.deepEqual(
    after.commits.map(({ action, cause, member: by, parts }) => [action, cause, by, parts]),
    Array.from({ length: 2 }, () => ["core.role.give", "command", null, [{ name: "core.role.give" }]]),
  );
  const entries = {
    ...after,
    changes: after.changes.filter(({ version }) => version === 2),
    values: after.values.filter(({ version }) => version === 2),
  };
  assert.deepEqual([entries.changes.length, entries.changes[0]?.kind], [1, "update"]);
  assert.deepEqual(proven(entries), { "core.roles": [[], ["owner"]] });

  const again = await give(["agent", "owner"]);
  assert.deepEqual(again && { ...again, held: again.held.toSorted() }, {
    ...{ member, added: false, given: [], held: ["agent", "owner"] },
  });
  assert.deepEqual(await saved(), after);
  // Two at once for somebody who is there: each role is given once, so the second one reads the roles again.
  const twice = await Promise.all([give(["lead"]), give(["lead"])]);
  assert.deepEqual(twice.map((one) => one && "given" in one && one.given).toSorted(), [[], ["lead"]]);
  assert.deepEqual((await saved()).members, [{ id: member, name: "Ana", version: 3 }]);
  // The same for somebody new: both roles are there, and none twice.
  const user = uuid("2");
  const both = await Promise.all([give(["agent"], { user }), give(["agent", "lead"], { user })]);
  assert.equal(new Set(both.map((one) => one?.member)).size, 1);
  assert.deepEqual(both.map((one) => one?.added).toSorted(), [false, true]);
  const { roles } = await saved();
  assert.deepEqual(
    roles.filter((one) => one.member_id === both[0]?.member).map(({ role }) => role),
    ["agent", "lead"],
  );
});

test(`${engine}: (S) RFC 38 rule 25: whoever is suspended or was removed gets no role, also at the last moment`, async (t) => {
  const { database, add, give, saved } = await open(t);
  await add({ user: ana, roles: ["agent"] });
  const change = (state: string) => (session: Session) => {
    const members = session.build.updateTable("sys_member").set({ state });
    return session.run(members.where("workspace_id", "=", acme));
  };
  const before = await saved();
  for (const state of ["suspended", "removed"]) {
    await database.transaction(acme, change("active"));
    // It has read that they are active, and waits for the workspace. Then the other one ends.
    const reached = Promise.withResolvers<void>();
    const watched: Database = {
      ...database,
      transaction: (workspace, work, options) =>
        database.transaction(
          workspace,
          (session) =>
            work({
              ...session,
              run: (query) => {
                reached.resolve();
                return session.run(query);
              },
            }),
          options,
        ),
    };
    // Beside each other: a call inside the function of another one is refused.
    const holds = Promise.withResolvers<void>();
    const other = database.transaction(acme, async (session) => {
      await raiseAccess(session);
      await change(state)(session);
      holds.resolve();
      await reached.promise;
    });
    await Promise.race([holds.promise, other]);
    const late = give(["owner"], {}, watched);
    await Promise.race([reached.promise, late]);
    await other;
    assert.equal(await late, undefined, state);
    assert.equal(await give(["owner", "agent"], { name: "Anna" }), undefined, state);
    const { access: _, ...after } = await saved();
    const { access: __, ...rest } = before;
    assert.deepEqual(after, rest, state);
  }
});
