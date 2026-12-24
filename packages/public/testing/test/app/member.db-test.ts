// A test asks as a member with certain roles (RFC 33 rule 14).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type Database, openDatabase } from "@unpublished/database";
import { ActionError, type TestApp, type TestClient, testApp } from "@unpublished/testing";
import { folderWith } from "../support/folder.ts";
import { databasesOfTheKit, setup } from "../support/relay.ts";

const files = {
  "package.json": { type: "module" },
  "app.config.json": { app: "rentals", plugins: [] },
  "schema/rental.json": {
    ...{ format: 1, id: "col_rental", name: "rental", plural: "rentals", scope: "workspace" },
    fields: [{ id: "fld_due", name: "due", type: "date", required: true, personal: false }],
  },
  "actions/check.ts": `import { boolean, defineAction, text } from "@unpublished/sdk";
    export const check = defineAction("rental.check", { summary: "Says whether a rental is late", risk: "low",
      input: { rental: text({ required: true }) }, output: { late: boolean({ required: true }) },
      async run(ctx, { rental }) {
        const { due } = await ctx.data("rental").get(rental);
        return { late: due < ctx.now.slice(0, 10) };
      } });`,
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    export const clerk = defineRole("clerk", { grants: [allow("rental.create")] });
    export const lead = defineRole("lead", { grants: [allow("rental.check"), allow("rental.read")] });`,
};

let app: TestApp;
let database: Database;
before(async () => {
  app = await testApp(await folderWith(files));
  const [name = ""] = await databasesOfTheKit();
  const { password, database: _, ...server } = setup;
  database = await openDatabase({ ...server, name, password: { reveal: () => password }, tls: false });
});
after(() => database.close());

const rental = { due: "2020-01-05" };
/** What each of the two actions says to this one: "done", or the code. */
async function mayDo(client: TestClient, id: unknown): Promise<readonly string[]> {
  const answers = [await client.tryRun("rental.create", rental), await client.tryRun("rental.check", { rental: id })];
  return answers.map((answer) => (answer.ok ? "done" : answer.code));
}
/** The members of a workspace, with the name of each. */
const membersIn = (workspace: string) =>
  database.read(workspace, ({ build, rows }) =>
    rows(build.selectFrom("sys_member").select(["id", "name"]).where("workspace_id", "=", workspace), {
      ...{ id: "id", name: "text" },
    }),
  );
const refused = (code: string, says: RegExp) => (error: unknown) => {
  assert.ok(error instanceof Error && "code" in error);
  assert.equal(error.code, code);
  assert.match(error.message, says);
  return true;
};

test("RFC 33 rule 14: each member may do what their roles allow, and with two roles both", async () => {
  const { system, member } = await app.workspace();
  const { id } = await system.run("rental.create", rental);
  const denied = "access.denied";
  const expected: readonly [readonly string[], readonly string[]][] = [
    [["clerk"], ["done", denied]],
    [["lead"], [denied, "done"]],
    [
      ["clerk", "lead"],
      ["done", "done"],
    ],
    [
      ["clerk", "clerk"],
      ["done", denied],
    ],
    [[], [denied, denied]],
    // An owner has no right to a record of the app (RFC 38 rule 9).
    [["owner"], [denied, denied]],
  ];
  for (const [roles, says] of expected) {
    assert.deepEqual(await mayDo(await member({ roles }), id), says, roles.join());
  }
});

test("RFC 33 rule 15: run of a member throws the refusal", async () => {
  const { member } = await app.workspace();
  const nobody = await member({ roles: [] });
  await assert.rejects(nobody.run("rental.create", rental), (error) => {
    assert.ok(error instanceof ActionError);
    return refused("access.denied", /./)(error);
  });
});

test("(S) RFC 33 rule 14: a role that the app does not have is named, test.all too, and no member is made", async () => {
  const { id, member } = await app.workspace();
  for (const role of ["clrk", "Clerk", "public", "test.all"]) {
    await assert.rejects(member({ roles: ["clerk", role] }), (error) => {
      assert.ok(error instanceof Error && !error.message.includes('"clerk"'), String(error));
      return refused("test.unknown_role", new RegExp(`^"${role.replace(".", "\\.")}" `))(error);
    });
  }
  assert.deepEqual(await membersIn(id), []);
});

test("RFC 33 rule 14: a member has the name that the test gives, or none", async () => {
  const { id, member } = await app.workspace();
  const [zoe, other] = [await member({ roles: [], name: "Zoé" }), await member({ roles: [] })];
  const found = new Map((await membersIn(id)).map((one) => [one.id, one.name]));
  assert.deepEqual([found.size, found.get(zoe.member ?? ""), found.get(other.member ?? "")], [2, "Zoé", null]);
  await assert.rejects(member({ roles: [], name: "z".repeat(513) }), refused("input.invalid", /name/));
  assert.equal((await membersIn(id)).length, 2);
});

test("the history says which member asked, and none for system", async () => {
  const { id, system, member } = await app.workspace();
  const ana = await member({ roles: ["clerk"] });
  assert.equal(system.member, undefined);
  await system.run("rental.create", rental);
  await ana.run("rental.create", rental);
  const commits = await database.read(id, ({ build, rows }) =>
    rows(
      build
        .selectFrom("sys_commit")
        .select("member")
        .where("workspace_id", "=", id)
        .where("action", "=", "rental.create"),
      { member: "id" },
    ),
  );
  assert.equal(commits.length, 2);
  assert.deepEqual(new Set(commits.map((commit) => commit.member)), new Set([null, ana.member]));
});

test("(S) the roles are those in the database at each request: one that is taken away counts no more", async () => {
  const { id, member } = await app.workspace();
  const ana = await member({ roles: ["clerk"] });
  assert.equal((await ana.tryRun("rental.create", rental)).ok, true);
  await database.transaction(id, ({ build, run }) =>
    run(build.deleteFrom("sys_member_role").where("workspace_id", "=", id).where("role", "=", "clerk")),
  );
  await assert.rejects(ana.run("rental.create", rental), refused("access.denied", /./));
});
