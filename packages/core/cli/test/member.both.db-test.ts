// `member add` on each server: the real program, as a process of its own (RFC 38 rule 25, RFC 26 rules 14, 27 and 28).
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { makeDefaultWorkspace } from "@unpublished/control-plane";
import { openDatabase, openDirectory } from "@unpublished/database";
import { scheduleTimes } from "@unpublished/runtime";
import { addressOf, appAfter, setup } from "./support/database-app.ts";
import { runBeside } from "./support/program.ts";

const packages = join(import.meta.dirname, "../../../../node_modules/@unpublished");
const development = { APP__CORE__ENVIRONMENT: "development" };
const member = /^member:([0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\n$/u;
/** What the loaded code prints must not get into the answer, and it gets no variable of the command. */
const trap = `console.log("loaded");
if (process.env.DB_PASSWORD !== undefined) throw new Error("it sees the password");
`;
const roles = `import { allow, defineRole } from "@unpublished/sdk";
export const agent = defineRole("agent", { grants: [allow("customer.read")] });
export const lead = defineRole("lead", { grants: [allow("customer.read")] });
`;

const add = (app: string, variables: Record<string, string>, ...options: string[]) =>
  runBeside(app, ["member", "add", ...options], variables);

/** An app with two roles, whose database has every migration. */
async function deskWithRoles(t: TestContext) {
  const { app, name } = await appAfter(t, "resolve", "migrate", "expand");
  writeFileSync(
    join(app, "package.json"),
    JSON.stringify({ name: "desk", version: "1.0.0", private: true, type: "module" }),
  );
  symlinkSync(packages, join(app, "node_modules/@unpublished"));
  mkdirSync(join(app, "access"));
  writeFileSync(join(app, "access/roles.ts"), roles);
  return { app, name, variables: { ...addressOf(name), ...development } };
}

/** With its workspace, as the first start makes it. */
async function open(t: TestContext) {
  const { app, name, variables } = await deskWithRoles(t);
  writeFileSync(join(app, "access/roles.ts"), `${roles}${trap}`);
  const directory = await openDirectory({ ...setup, name, max: 1 });
  const workspace = await makeDefaultWorkspace(directory, "one", scheduleTimes).finally(directory.close);
  assert.ok(workspace);
  /** The members and their roles as they stand in the tables, and how often the roles changed. */
  const saved = async (id = workspace) => {
    const database = await openDatabase({ ...setup, name, max: 1 });
    const read = database.read(id, async (session) => {
      const own = (table: string) => session.build.selectFrom(table).where("workspace_id", "=", session.workspaceId);
      const found = own("sys_member").select(["id", "name", "user_id"]).orderBy("id");
      const given = own("sys_member_role").select(["member_id", "role"]).orderBy("member_id").orderBy("role");
      const versions = await session.rows(own("sys_access").select("version"), { version: "integer" });
      return {
        members: (await session.rows(found, { id: "id", name: "text", user_id: "id" })).map((row) => ({ ...row })),
        roles: (await session.rows(given, { member_id: "id", role: "text" })).map((row) => [row.member_id, row.role]),
        access: versions.map(({ version }) => Number(version)),
      };
    });
    return read.finally(() => database.close());
  };
  return { app, name, variables, workspace, saved };
}
const empty = { members: [], roles: [], access: [] };
const failed = (status: number, stdout: string) => ({ status, stdout, stderr: "" });

function idIn({ status, stdout, stderr }: Awaited<ReturnType<typeof add>>): string {
  assert.deepEqual([status, stderr], [0, ""], stdout);
  const [, id] = member.exec(stdout) ?? [];
  assert.ok(id, stdout);
  return id;
}

test("RFC 38 rule 25: it makes a member with the roles, and prints the ID alone; a second time it makes another", async (t) => {
  const { app, variables, workspace, saved } = await open(t);
  const first = idIn(await add(app, variables, "--roles", "core.owner,agent"));
  const one = { id: first, name: null, user_id: null };
  assert.deepEqual(await saved(), {
    ...{ members: [one], access: [1] },
    roles: [
      [first, "agent"],
      [first, "core.owner"],
    ],
  });
  const second = idIn(await add(app, variables, "--roles=lead", "--name=Zoë", "--workspace=default"));
  const { stdout, ...rest } = await add(app, variables, "--roles=lead", `--workspace=${workspace}`, "--json");
  assert.deepEqual(rest, { status: 0, stderr: "" });
  const { result, ...others } = JSON.parse(stdout);
  assert.deepEqual([others, Object.keys(result)], [{ ok: true, problems: [] }, ["member"]]);
  const third = idIn({ status: 0, stdout: `${result.member}\n`, stderr: "" });
  assert.equal(new Set([first, second, third]).size, 3);
  assert.deepEqual((await saved()).members, [
    one,
    { id: second, name: "Zoë", user_id: null },
    { id: third, name: null, user_id: null },
  ]);
});

const signIn = (setting: string) =>
  failed(
    3,
    `error cli.sign_in_required
  This database counts as production. There, a member is always a person who can sign in.
  Where: settings["core"]["${setting}"]
  Fix: add "--address=" with the address of the person. For trying out what a role may do, use a database for development.
`,
  );

test("(S) RFC 38 rule 27: in production it is refused without an address, whatever the workspace and the role are, and nothing is written", async (t) => {
  const { app, name, saved } = await open(t);
  const { APP__CORE__DATABASE_HOST: host = "", ...others } = addressOf(name);
  const calls = [["--roles=core.owner"], ["--roles=boss"], ["--roles=core.owner", "--workspace=default"]];
  calls.push(
    ["--roles=core.owner", "--workspace=acme"],
    ["--roles=,"],
    ["--roles=core.owner", `--name=${"a".repeat(513)}`],
  );
  for (const options of calls) {
    assert.deepEqual(await add(app, addressOf(name), ...options), signIn("environment"));
  }
  // The word in .env does not speak of a host in a variable (RFC 26 rule 27).
  const inFile = Object.entries({ ...others, ...development, APP__CORE__DATABASE_HOST: "nowhere.invalid" });
  writeFileSync(join(app, ".env"), inFile.map(([key, value]) => `${key}=${value}\n`).join(""));
  const variables = { APP__CORE__DATABASE_HOST: host, APP__CORE__DATABASE_TLS: "false" };
  for (const options of calls) {
    assert.deepEqual(await add(app, variables, ...options), signIn("databaseHost"));
  }
  assert.deepEqual(await saved(), empty);
});
