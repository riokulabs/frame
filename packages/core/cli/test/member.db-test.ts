// `member add` on each server: the real program, as a process of its own (RFC 38 rule 25, RFC 26 rules 14, 27 and 28).
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { makeDefaultWorkspace } from "@unpublished/control-plane";
import { openDatabase, openDirectory } from "@unpublished/database";
import { scheduleTimes } from "@unpublished/runtime";
import { addressOf, appAfter, engine, files, line, setup, switchedToMany } from "./support/database-app.ts";
import { runBeside } from "./support/program.ts";
import { running, startOnServer } from "./support/starting.ts";

const packages = join(import.meta.dirname, "../../../../node_modules/@unpublished");
const development = { APP__CORE__ENVIRONMENT: "development" };
const order = {
  ...{ ...files["schema/customer.json"], id: "col_order", name: "order", plural: "orders" },
  fields: [{ id: "fld_text", name: "text", type: "string", personal: false }],
};
const elsewhere = "019b0000-0000-7000-8000-0000000000aa";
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
  const first = idIn(await add(app, variables, "--roles", "owner,agent"));
  const one = { id: first, name: null, user_id: null };
  assert.deepEqual(await saved(), {
    ...{ members: [one], access: [1] },
    roles: [
      [first, "agent"],
      [first, "owner"],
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

test("RFC 35 rule 32: with a role that is not there nothing is written, also beside one that is", async (t) => {
  const { app, variables, saved } = await open(t);
  for (const [given, wrong] of [
    ["boss", "boss"],
    ["agent,boss", "boss"],
    ["public", "public"],
  ]) {
    assert.deepEqual(
      await add(app, variables, `--roles=${given}`),
      failed(
        1,
        `error input.invalid
  "${wrong}" is no role that a member can have in this app.
  Where: command line: --roles
  Fix: write names of these, with a comma between two: "owner", "agent", "lead".
`,
      ),
    );
  }
  assert.deepEqual(await saved(), empty);
});

test("(S) RFC 35 rule 11: a workspace that is not there gets no member", async (t) => {
  const { app, variables, saved } = await open(t);
  for (const given of ["acme", "Default", elsewhere]) {
    assert.deepEqual(
      await add(app, variables, "--roles=agent", `--workspace=${given}`),
      failed(
        1,
        `error workspace.not_found
  The app has no workspace "${given}".
  Where: command line: --workspace
  Fix: look at the name. If the app has only one workspace, leave "--workspace" out.
`,
      ),
    );
  }
  assert.deepEqual([await saved(), await saved(elsewhere)], [empty, empty]);
});

test("RFC 38 rule 25: with several workspaces it has to be told which, and takes only one that is ready", async (t) => {
  const { app, name, variables: before, saved } = await open(t);
  let directory: Awaited<ReturnType<typeof openDirectory>> | undefined;
  // What is registered first runs first, and PostgreSQL drops no database that somebody uses.
  t.after(() => directory?.close());
  const { control, many } = await switchedToMany(t, app, name);
  const variables = { ...before, ...many };
  directory = await openDirectory({ ...setup, name: control, max: 1 });
  await directory.add({ id: elsewhere, name: "acme", state: "provisioning", epoch: 1 });
  const early = await add(app, variables, "--roles=agent", "--workspace=acme");
  assert.deepEqual([early.status, early.stdout.split("\n", 1)], [1, ["error workspace.not_found"]]);
  await directory.activate(elsewhere);
  assert.deepEqual(
    await add(app, variables, "--roles=agent"),
    failed(
      3,
      `error cli.missing_value
  The app has more than one workspace, and "--workspace" does not say which.
  Where: command line
  Fix: write "--workspace=" and the name or the ID of one.
`,
    ),
  );
  assert.deepEqual([await saved(), await saved(elsewhere)], [empty, empty]);
});

test("RFC 35 rule 6: before the first start there is no workspace, and it says what makes one", async (t) => {
  const { app, name, variables } = await deskWithRoles(t);
  assert.deepEqual(
    await add(app, variables, "--roles=agent"),
    failed(
      1,
      `error workspace.not_found
  The app has no workspace yet.
  Fix: start the app once: that makes one. The command: "fw-dev start".
`,
    ),
  );
  assert.deepEqual(await startOnServer(app, addressOf(name)), running);
  idIn(await add(app, variables, "--roles=agent"));
});

test("RFC 20 rule 36: in a database without the migrations it names the command that brings them", async (t) => {
  const { app, name, file } = await appAfter(t, "resolve", "migrate");
  assert.deepEqual(
    await add(app, { ...addressOf(name), ...development }, "--roles=owner"),
    failed(
      1,
      `error migration.not_applied
  This database does not have all migrations of this release yet.
  Where: ${file}
  Fix: Expand the database with the files of this release. The command: "fw-dev migrate expand".
`,
    ),
  );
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
  const calls = [["--roles=owner"], ["--roles=boss"], ["--roles=owner", "--workspace=default"]];
  calls.push(["--roles=owner", "--workspace=acme"], ["--roles=,"], ["--roles=owner", `--name=${"a".repeat(513)}`]);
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

const unavailable = (reason = "") =>
  failed(
    1,
    `error database.unavailable
  The database cannot be used now.${reason}
  Where: settings["core"]
  Fix: check that it runs, and that "databaseHost", "databasePort", "databaseName", "databaseUser", "databasePassword" and "databaseTls" are right. Then run this again.
`,
  );

test("(S) RFC 26 rule 15: a wrong password and a lost connection show no password, and write nothing", async (t) => {
  const { app, name, variables, saved } = await open(t);
  const refused = ` The reason has the code ${{ postgres: "28P01", mariadb: "1045" }[engine]}.`;
  assert.deepEqual(
    await add(app, { ...variables, DB_PASSWORD: "geheim-1" }, "--roles=owner"),
    unavailable(refused),
    "a wrong password",
  );
  let wasLost = false;
  const { port } = await line(t, (sent, cut) => {
    if (/insert into .sys_member\W/iu.test(sent)) {
      wasLost = true;
      cut();
    }
  });
  assert.deepEqual(
    await add(app, { ...variables, ...addressOf(name, port) }, "--roles=owner"),
    unavailable(),
    "a connection that is lost while it writes",
  );
  assert.ok(wasLost);
  assert.deepEqual(await saved(), empty);
});

test("(S) RFC 50 rule 5: a wrong name or list of roles is refused before the database is asked, and is not shown", async (t) => {
  const { app, name } = await appAfter(t, "resolve");
  const variables = { ...addressOf(name), ...development, DB_PASSWORD: "geheim-1" }; // With this one, nobody could ask.
  const long = "geheim".repeat(100);
  assert.deepEqual(
    await add(app, variables, "--roles=owner", `--name=${long}`),
    failed(
      2,
      `error cli.invalid_value
  "--name" is not right. Expected: a text of at most 512 characters.
  Where: command line: --name
  Fix: write how the member is called, or leave it out.
`,
    ),
  );
  for (const list of ["owner,", ",", "owner,,agent"]) {
    assert.deepEqual(
      await add(app, variables, `--roles=${list}`),
      failed(
        2,
        `error cli.invalid_value
  "--roles" has a comma without a name before or after it.
  Where: command line: --roles
  Fix: write the names of roles with a comma between two, such as "--roles=owner,agent".
`,
      ),
    );
  }
  assert.deepEqual(
    await add(app, {}),
    failed(
      3,
      `error cli.missing_value
  "--roles" is missing, and nobody is there who could be asked.
  Where: command line
  Fix: write "--roles=" and the value.
`,
    ),
  );
});

test("RFC 26 rule 14: what the loaded app says is wrong comes out once, and nothing is written", async (t) => {
  const { app, variables, saved } = await open(t);
  writeFileSync(join(app, "schema/order.json"), JSON.stringify(order));
  assert.deepEqual(
    await add(app, variables, "--roles=owner"),
    failed(
      1,
      `error migration.missing
  The schema of the app differs from its last finished migration.
  Where: migrations
  Fix: Plan a migration and finish it. The command: "fw-dev migrate plan".
`,
    ),
  );
  assert.deepEqual(await saved(), empty);
});

test("(S) RFC 26 rule 14: an app that does not hold together gets no member, and its error shows no text of the code", async (t) => {
  const { app, variables, saved } = await open(t);
  writeFileSync(
    join(app, "access/roles.ts"),
    'setTimeout(() => { throw new Error("geheim"); }); await new Promise(() => {});',
  );
  const { status, stdout, stderr } = await add(app, variables, "--roles=owner");
  assert.deepEqual([status, stdout.split("\n", 1), stderr], [1, ["error cli.internal_error"], ""]);
  assert.doesNotMatch(stdout, /geheim/u);
  assert.deepEqual(await saved(), empty);
});

test("RFC 26 rule 49: the help says who can sign in as this member, and that it runs code of the app", async (t) => {
  const { app } = await appAfter(t);
  assert.deepEqual(await add(app, {}, "--help"), {
    status: 0,
    stdout: `Usage: fw-dev member add [options]

Add a member with roles to a workspace, and print the ID that --as takes
With --address, it lets in the person who signed up with it. If they are a member already, they get those of the roles
that they lack. This works in production too, also for the first owner. Without it, nobody can sign in as this member:
it is for trying out what a role may do, each run makes a new one, and it works only with a database for development.
It runs the code of the app and its plugins, and sends the password of the database to the host that the app names, so
use it only with an app that you trust.

Options:
  --roles <value>      The names of its roles, with a comma between two, such as owner,agent
  --address <value>    The address with which this person has signed up
  --name <value>       How the member is called
  --workspace <value>  The name or the ID of the workspace. It may be left out if the app has only one
  --app <value>        The folder of the app, in place of the nearest one from here upwards
  --help               Show this text
  --json               Give the answer as one JSON object
`,
    stderr: "",
  });
});
