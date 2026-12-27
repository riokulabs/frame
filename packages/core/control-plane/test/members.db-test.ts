import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Database, Session } from "@unpublished/database";
import { addMember, MemberError } from "../src/members.ts";
import { engine, openDesk } from "./support/database.ts";

const uuid = (last: string) => `019b0000-0000-7000-8000-${last.padStart(12, "0")}`;
const [acme, birch, ana, ben] = [uuid("aa"), uuid("bb"), uuid("1"), uuid("2")];
const known = ["agent", "lead"];
const version7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** The table with the folded names. The hash is from another program: SHA-256 of `["fold1","sys_member"]`. */
const folded = "sys_fold1_sys_member_6609a5c022";
interface Where {
  readonly at?: Database;
  readonly workspace?: string;
  readonly name?: string;
}

async function open(t: TestContext) {
  const { database, tables } = await openDesk(t);
  const add = (roles: readonly string[], user?: string, { at = database, workspace = acme, name }: Where = {}) =>
    addMember(at, workspace, {
      roles,
      known,
      ...(user === undefined ? {} : { user }),
      ...(name === undefined ? {} : { name }),
    });
  /** Every row that stands in one of the tables with a workspace, without the moments. */
  const saved = (workspace = acme) =>
    database.read(workspace, async (session) => {
      const { build, workspaceId } = session;
      const own = (table: string) => build.selectFrom(table).where("workspace_id", "=", workspaceId);
      const members = await session.rows(
        own("sys_member")
          .select(["id", "user_id", "kind", "state", "name", "version", "edit_version", "created_by", "updated_by"])
          .orderBy("id"),
        {
          ...{
            id: "id",
            user_id: "id",
            kind: "text",
            state: "text",
            name: "text",
            version: "integer",
            edit_version: "integer",
          },
          ...{ created_by: "id", updated_by: "id" },
        },
      );
      const roles = await session.rows(
        own("sys_member_role").select(["member_id", "role", "given_by"]).orderBy("member_id").orderBy("role"),
        { member_id: "id", role: "text", given_by: "id" },
      );
      const folds = await session.rows(own(folded).select(["id", "name"]), { id: "id", name: "text" });
      const access = await session.rows(own("sys_access").select("version"), { version: "integer" });
      return {
        members: members.map((one) => ({
          ...one,
          folds: folds.filter(({ id }) => id === one.id).map(({ name }) => name),
        })),
        roles,
        access: access.map(({ version }) => Number(version)),
      };
    });
  /** How many rows each of the other tables of a workspace has. */
  const others = () =>
    database.read(acme, async (session) => {
      const seen: string[] = [];
      for (const { name, columns } of tables) {
        const isOther = !["sys_member", folded, "sys_member_role", "sys_access"].includes(name);
        if (isOther && columns.some((column) => column.name === "workspace_id")) {
          const query = session.build.selectFrom(name).select("workspace_id").where("workspace_id", "=", acme);
          seen.push(...(await session.rows(query, { workspace_id: "id" })).map(() => name));
        }
      }
      return seen;
    });
  return { database, add, saved, others };
}

const memberOf = (id: string, user: string | null, name: string | null = null, folds = name) => ({
  ...{ id, user_id: user, kind: "person", state: "active", version: 1, edit_version: 1 },
  ...{ created_by: null, updated_by: null, name, folds: [folds] },
});
const roleOf = (member: string, role: string) => ({ member_id: member, role, given_by: null });
const plain = (value: unknown) =>
  JSON.parse(JSON.stringify(value, (_, one: unknown) => (typeof one === "bigint" ? Number(one) : one)));
const nothing = { members: [], roles: [], access: [] };

test(`${engine}: (S) a new member never gets the ID of a record, also of a deleted one`, async (t) => {
  const { database, saved, others } = await open(t);
  const records = { [ana]: "live", [ben]: "deleted" };
  await database.transaction(acme, ({ build, run }) =>
    run(
      build
        .insertInto("sys_record")
        .values(Object.entries(records).map(([id, state]) => ({ workspace_id: acme, id, collection: "app.x", state }))),
    ),
  );
  for (const id of [ana, ben]) {
    await assert.rejects(addMember(database, acme, { id, roles: ["lead"], known }), { code: "database.conflict" });
  }
  assert.deepEqual([await saved(), await others()], [nothing, ["sys_record", "sys_record"]]);
  assert.equal(await addMember(database, birch, { id: ana, roles: [], known }), ana);
});

test(`${engine}: RFC 35 rule 32: a member is there together with their roles, and nothing else but one entry is written`, async (t) => {
  const { database, add, saved, others } = await open(t);
  const before = Date.now();
  // The clock of this computer is an hour behind, and that does not matter.
  t.mock.timers.enable({ apis: ["Date"], now: before - 3_600_000 });
  const id = await add(["lead", "owner", "lead"], ana);
  t.mock.timers.reset();
  assert.match(id, version7);
  assert.deepEqual(plain(await saved()), {
    ...{ members: [memberOf(id, ana)], roles: [roleOf(id, "lead"), roleOf(id, "owner")], access: [1] },
  });
  assert.deepEqual((await others()).sort(), ["sys_change", "sys_change_values", "sys_commit"]);

  const moments = await database.read(acme, async (session) => {
    const { build } = session;
    const member = build.selectFrom("sys_member").where("workspace_id", "=", acme);
    const role = build.selectFrom("sys_member_role").where("workspace_id", "=", acme);
    const [made] = await session.rows(member.select(["created_at", "updated_at"]), {
      ...{ created_at: "datetime", updated_at: "datetime" },
    });
    const given = await session.rows(role.select("given_at"), { given_at: "datetime" });
    return [made?.created_at, made?.updated_at, ...given.map(({ given_at }) => given_at)];
  });
  assert.equal(moments.length, 4);
  assert.equal(new Set(moments).size, 1);
  const at = Date.parse(String(moments[0]));
  assert.ok(before <= at && at <= Date.now(), String(moments[0]));
  assert.equal(Number.parseInt(id.slice(0, 13).replace("-", ""), 16), at, "the time in the ID");
});

test(`${engine}: RFC 35 rule 32: without roles, or without a user, a member is made too`, async (t) => {
  const { add, saved } = await open(t);
  const [first, second, third] = [await add([], ana), await add([]), await add([])];
  assert.equal(new Set([first, second, third]).size, 3);
  const { members, ...rest } = plain(await saved());
  assert.deepEqual(new Set(members), new Set([memberOf(first, ana), memberOf(second, null), memberOf(third, null)]));
  assert.deepEqual(rest, { roles: [], access: [3] });
});

test(`${engine}: (S) RFC 35 rule 32: for somebody who is there already, the ID comes back and nothing changes`, async (t) => {
  const { database, add, saved } = await open(t);
  const id = await add(["agent"], ana);
  await database.transaction(acme, (session) =>
    session.run(
      session.build
        .updateTable("sys_member")
        .set({ state: "suspended" })
        .where("workspace_id", "=", acme)
        .where("id", "=", id),
    ),
  );
  const before = await saved();
  assert.deepEqual([await add(["owner"], ana), await add([], ana)], [id, id]);
  assert.deepEqual(await saved(), before);
  assert.equal(before.members[0]?.state, "suspended");
});

test(`${engine}: RFC 35 rule 32: the same user in two workspaces is two members`, async (t) => {
  const { add, saved } = await open(t);
  const [here, there] = [await add(["agent"], ana), await add(["owner"], ana, { workspace: birch })];
  assert.notEqual(here, there);
  const one = (id: string, role: string) => ({ members: [memberOf(id, ana)], roles: [roleOf(id, role)], access: [1] });
  assert.deepEqual(plain([await saved(), await saved(birch)]), [one(here, "agent"), one(there, "owner")]);
});

test(`${engine}: (S) RFC 38 rule 2: a role that the app does not have is named, and nothing is written`, async (t) => {
  const { add, saved } = await open(t);
  const wrong = ["public", "csat.system", "Agent", "agent ", "", "constructor", "no\nrole"];
  for (const role of wrong) {
    await assert.rejects(add(["agent", role], ana), (error) => {
      assert.ok(error instanceof MemberError);
      assert.deepEqual([error.code, error.role], ["input.invalid", role]);
      assert.ok(error.message.includes(JSON.stringify(role)), error.message);
      return true;
    });
  }
  assert.deepEqual(await saved(), nothing);
  await assert.rejects(addMember(await gone(t), acme, { roles: ["public"], known: ["public"] }), MemberError);

  await add(["agent"], ana);
  const before = await saved();
  await assert.rejects(add(["lad"], ana), MemberError, "also for somebody who is there already");
  assert.deepEqual(await saved(), before);
});

/** Nothing may ask it. */
async function gone(t: TestContext): Promise<Database> {
  const { database } = await openDesk(t);
  const refuse = () => assert.fail("The database was asked.");
  return { ...database, read: refuse, transaction: refuse };
}

test(`${engine}: RFC 38 rule 4: the same user 20 times at once is one member`, async (t) => {
  const { add, saved } = await open(t);
  // Once in a new workspace, and once where the number is there already.
  const first = await Promise.all(Array.from({ length: 20 }, () => add(["agent", "lead"], ana)));
  const second = await Promise.all(Array.from({ length: 20 }, () => add(["agent"], ben)));
  const [id, other] = [String(first[0]), String(second[0])];
  assert.deepEqual([new Set(first), new Set(second)], [new Set([id]), new Set([other])]);
  const { members, roles, access } = plain(await saved());
  assert.deepEqual(new Set(members), new Set([memberOf(id, ana), memberOf(other, ben)]));
  assert.deepEqual(new Set(roles), new Set([roleOf(id, "agent"), roleOf(id, "lead"), roleOf(other, "agent")]));
  assert.deepEqual([members.length, roles.length, access], [2, 3, [2]]);
});

test(`${engine}: RFC 38 rule 4: two users as the first two of a new workspace are both in`, async (t) => {
  const { add, saved } = await open(t);
  for (let round = 0; round < 10; round += 1) {
    const workspace = uuid(`a${round}`);
    const ids = await Promise.all([ana, ben].map((user) => add(["agent"], user, { workspace })));
    const { members, roles, access } = await saved(workspace);
    assert.deepEqual(new Set(members.map(({ id }) => id)), new Set(ids));
    assert.deepEqual([members.length, roles.length, access], [2, 2, [2]]);
  }
});

test(`${engine}: (S) RFC 35 rule 32: cut off after any statement, neither the member nor a role is there`, async (t) => {
  const { database, add, saved, others } = await open(t);
  await add([], ben);
  const before = await saved();
  const entries = await others();
  let cuts = 0;
  for (let after = 1; ; after += 1) {
    const at = cutting(database, after);
    try {
      await add(["agent", "lead"], ana, { at, name: "Ana" });
      break;
    } catch (error) {
      assert.equal((error as Error).message, "cut off");
      assert.deepEqual(await saved(), before, `after ${after} statements`);
      assert.deepEqual(await others(), entries, `after ${after} statements`);
      cuts += 1;
    }
  }
  // At least one look, the number, the member, their folded name, the roles, and the three rows of the entry.
  assert.ok(cuts >= 8, String(cuts));
  assert.deepEqual((await saved()).access, [2]);
});

/** Does this many statements, over all transactions, and then the function hears an error in place of the answer. */
function cutting(database: Database, after: number): Database {
  let done = 0;
  const cut = (session: Session): Session => {
    const counted = async <A>(answer: Promise<A>): Promise<A> => {
      const value = await answer;
      done += 1;
      if (done === after) {
        throw new Error("cut off");
      }
      return value;
    };
    return {
      ...session,
      rows: (query, shape) => counted(session.rows(query, shape)),
      run: (query) => counted(session.run(query)),
    };
  };
  return {
    ...database,
    transaction: (workspace, run) => database.transaction(workspace, (session) => run(cut(session))),
  };
}

test(`${engine}: (S) RFC 35 rule 32: what is not an ID of a user is refused, and an unknown one is taken`, async (t) => {
  const { add, saved } = await open(t);
  for (const user of ["", "ana@example.com", ana.toUpperCase(), `${ana} `]) {
    await assert.rejects(add([], user), (error) => {
      assert.ok(error instanceof MemberError);
      assert.deepEqual([error.code, error.message.includes("example.com")], ["input.invalid", false]);
      return true;
    });
  }
  assert.deepEqual(await saved(), nothing);
  assert.match(await add([], uuid("404")), version7);
});
