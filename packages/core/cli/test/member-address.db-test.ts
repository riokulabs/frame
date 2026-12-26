// `member add --address` on each server: the real program, as a process of its own (RFC 38 rules 25, 27 and 29). That the person gets in
// with it: tests/member-address.db-test.ts.
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { makeDefaultWorkspace } from "@unpublished/control-plane";
import { accountsOf, openDatabase, openDirectory } from "@unpublished/database";
import { addressOf, appAfter, engine, line, setup, switchedToMany } from "./support/database-app.ts";
import { runBeside } from "./support/program.ts";

const packages = join(import.meta.dirname, "../../../../node_modules/@unpublished");
const roles = `import { allow, defineRole } from "@unpublished/sdk";
export const agent = defineRole("agent", { grants: [allow("customer.read")] });
export const lead = defineRole("lead", { grants: [allow("customer.read")] });
`;
const [ana, ben] = ["ana@example.com", "ben@example.com"];
const elsewhere = "019b0000-0000-7000-8000-0000000000aa";

/** An app with its workspace, in which Ana has signed up, and Ben has only asked to. */
async function open(t: TestContext) {
  const { app, name } = await appAfter(t, "resolve", "migrate", "expand");
  writeFileSync(join(app, "package.json"), JSON.stringify({ name: "desk", private: true, type: "module" }));
  symlinkSync(packages, join(app, "node_modules/@unpublished"));
  mkdirSync(join(app, "access"));
  writeFileSync(join(app, "access/roles.ts"), roles);
  const directory = await openDirectory({ ...setup, name, max: 1 });
  t.after(directory.close);
  const workspace = await makeDefaultWorkspace(directory, "one");
  assert.ok(workspace);
  const database = await openDatabase({ ...setup, name, max: 1 });
  t.after(() => database.close());
  const tables = accountsOf(database);
  const user = await tables.addUser(ana);
  await tables.setPassword(user, "a hash");
  await tables.putLink({ kind: "sign-up", address: ben }, "x".repeat(43));

  /** The members, their roles and how often these changed, whole. */
  const saved = (id = workspace) =>
    database.read(id, async (session) => {
      const own = (table: string) => session.build.selectFrom(table).where("workspace_id", "=", session.workspaceId);
      const members = own("sys_member").select(["id", "name", "user_id", "state", "version"]).orderBy("id");
      const given = own("sys_member_role").select(["member_id", "role"]).orderBy("member_id").orderBy("role");
      const types = { id: "id", name: "text", user_id: "id", state: "text", version: "integer" } as const;
      return {
        members: (await session.rows(members, types)).map((row) => ({ ...row, version: Number(row.version) })),
        roles: (await session.rows(given, { member_id: "id", role: "text" })).map((row) => [row.member_id, row.role]),
        access: (await session.rows(own("sys_access").select("version"), { version: "integer" })).map((row) =>
          Number(row.version),
        ),
      };
    });
  const add = (options: readonly string[], more: Record<string, string> = {}) =>
    runBeside(app, ["member", "add", ...options], {
      ...{ ...addressOf(name), APP__CORE__ENVIRONMENT: "development" },
      ...more,
    });
  /** What no command can do yet. */
  const change = (values: object) =>
    database.transaction(workspace, ({ build, run, workspaceId }) =>
      run(build.updateTable("sys_member").set(values).where("workspace_id", "=", workspaceId)),
    );
  return { add, app, name, user, saved, change, database, tables, workspace };
}
const empty = { members: [], roles: [], access: [] };
const again = "This person was a member already, with these roles. Nothing has changed.\n";
function resultIn({ status, stdout, stderr }: Awaited<ReturnType<typeof runBeside>>) {
  assert.deepEqual([status, stderr], [0, ""], stdout);
  return JSON.parse(stdout).result;
}

test("RFC 38 rule 25: whoever signed up becomes a member once, however the address is written, and later gets the roles that they lack", async (t) => {
  const { add, user, saved, change } = await open(t);
  const made = await add(["--address=ANA@Example.com", "--roles=agent", "--name=Ana"]);
  const [, id = assert.fail(made.stdout + made.stderr)] = /^member:(\S+)\n$/u.exec(made.stdout) ?? [];
  assert.deepEqual([made.status, made.stderr], [0, ""]);
  const after = {
    members: [{ id, name: "Ana", user_id: user, state: "active", version: 1 }],
    roles: [[id, "agent"]],
    access: [1],
  };
  assert.deepEqual(await saved(), after);
  const wrong = await add([`--address=${ana}`, "--roles=owner,boss"]);
  assert.deepEqual([wrong.status, wrong.stdout.split("\n", 1), wrong.stderr], [1, ["error input.invalid"], ""]);
  assert.deepEqual(await saved(), after);

  const other = [`--address=${ana}`, "--roles=owner,agent", "--name=Anna"];
  const stderr = 'This person was a member already. Now they also have: "owner". Their name is as before.\n';
  assert.deepEqual(await add(other), { status: 0, stdout: `member:${id}\n`, stderr });
  const owner = {
    members: [{ id, name: "Ana", user_id: user, state: "active", version: 2 }],
    roles: [...after.roles, [id, "owner"]],
    access: [2],
  };
  assert.deepEqual(await saved(), owner);
  assert.deepEqual(await add(other), { status: 0, stdout: `member:${id}\n`, stderr: again });
  assert.deepEqual(resultIn(await add([...other, "--json"])), { member: `member:${id}`, added: false, given: [] });
  assert.deepEqual(await saved(), owner);

  // Nobody gets back in by this.
  await change({ state: "suspended" });
  const refused = await add([`--address=${ana}`, "--roles=lead", "--json"]);
  assert.deepEqual([refused.status, JSON.parse(refused.stdout).problems[0].code], [1, "data.conflict"]);
  assert.deepEqual(await saved(), { ...owner, members: [{ ...owner.members[0], state: "suspended" }] });
});

test("RFC 35 rule 32: two at the same moment make one member, and one of them says that it did", async (t) => {
  const { add, saved } = await open(t);
  const call = [`--address=${ana}`, "--roles=agent", "--json"];
  const results = (await Promise.all([add(call), add(call)])).map(resultIn);
  assert.deepEqual(results.map(({ added }) => added).toSorted(), [false, true]);
  const { members, roles: given, access } = await saved();
  assert.deepEqual([members.map(({ id }) => `member:${id}`), given.length, access], [[results[0].member], 1, [1]]);
  assert.equal(results[1].member, results[0].member);
});

test("RFC 35 rule 32: a member of one workspace is a new one in another", async (t) => {
  const { add, app, name, saved } = await open(t);
  const first = resultIn(await add([`--address=${ana}`, "--roles=agent", "--json"]));
  const before = await saved();
  // Also the person has gone to the control database, with the same ID.
  const { control, many } = await switchedToMany(t, app, name);
  const directory = await openDirectory({ ...setup, name: control, max: 1 });
  await directory.add({ id: elsewhere, name: "acme", state: "active", epoch: 1 }).finally(directory.close);
  const second = resultIn(await add([`--address=${ana}`, "--roles=lead", "--workspace=acme", "--json"], many));
  assert.deepEqual([first.added, second.added, first.member === second.member], [true, true, false]);
  const { members, roles: given } = await saved(elsewhere);
  assert.deepEqual(
    [members.map(({ id }) => `member:${id}`), given.map(([, role]) => role)],
    [[second.member], ["lead"]],
  );
  assert.deepEqual(await saved(), before);
});

const unknown = {
  code: "cli.invalid_value",
  where: ["command line: --address"],
  message: '"--address" is no address with which somebody has signed up.',
  fix: "sign up with it in the app first, up to the choice of a password. Then run this again.",
};
test("(S) RFC 45: the answer is the same for each address that nobody has proven, and does not show it", async (t) => {
  const { add, saved } = await open(t);
  const stdout = `error ${unknown.code}\n  ${unknown.message}\n  Where: ${unknown.where[0]}\n  Fix: ${unknown.fix}\n`;
  // One who never asked, one who did not finish, and what is no address.
  const wrong = ["eva@example.com", ben, "geheim", `${ana} `, `${"a".repeat(990)}@example.com`, `${ana}\n${ben}`];
  for (const address of wrong) {
    const call = [`--address=${address}`, "--roles=owner"];
    assert.deepEqual(await add(call), { status: 2, stdout, stderr: "" }, address);
    const { status, stdout: json, stderr } = await add([...call, "--json"]);
    assert.deepEqual([status, JSON.parse(json), stderr], [2, { ok: false, result: null, problems: [unknown] }, ""]);
  }
  assert.deepEqual(await saved(), empty);
});

const production = { APP__CORE__ENVIRONMENT: "production" };
const codeOf = ({ status, stdout }: Awaited<ReturnType<typeof runBeside>>) => [
  status,
  JSON.parse(stdout).problems[0]?.code,
];

test("(S) RFC 38 rule 27: in production, whoever has an account is in at once, and nobody else", async (t) => {
  const { add, saved, change, user, database, tables, workspace } = await open(t);
  const call = (address: string, names: string) =>
    add([`--address=${address}`, `--roles=${names}`, "--json"], production);
  for (const [address, names, expected] of [
    [ben, "owner", [2, "cli.invalid_value"]],
    ["geheim", "owner", [2, "cli.invalid_value"]],
    [ana, "owner,boss", [1, "input.invalid"]],
  ] as const) {
    assert.deepEqual(codeOf(await call(address, names)), expected, address);
  }
  assert.deepEqual(await saved(), empty);

  // Two at the same moment make one member.
  const [one, two] = (await Promise.all([call(ana, "owner,lead"), call(ana, "owner,lead")])).map(resultIn);
  assert.deepEqual([one.added, two.added].toSorted(), [false, true]);
  assert.equal(one.member, two.member);
  const id = one.member.slice("member:".length);
  const after = {
    members: [{ id, name: null, user_id: user, state: "active", version: 1 }],
    roles: [
      [id, "lead"],
      [id, "owner"],
    ],
    access: [1],
  };
  assert.deepEqual(await saved(), after);
  // The history says that it was a command, and names nobody who did it.
  const entries = await database.read(workspace, ({ build, rows }) =>
    rows(build.selectFrom("sys_commit").select(["action", "cause", "member"]).where("workspace_id", "=", workspace), {
      ...{ action: "text", cause: "text", member: "id" },
    }),
  );
  assert.deepEqual(
    entries.map((entry) => ({ ...entry })),
    [{ action: "core.role.give", cause: "command", member: null }],
  );
  assert.deepEqual(resultIn(await call(ana, "lead,owner")), { member: one.member, added: false, given: [] });
  assert.deepEqual(await saved(), after);
  assert.deepEqual(resultIn(await call(ana, "agent")), { member: one.member, added: false, given: ["agent"] });

  // An owner alone opens no record, and the answer says so until there is another role.
  await tables.setPassword(await tables.addUser("olga@example.com"), "a hash");
  const olga = (names: string) => add(["--address=olga@example.com", `--roles=${names}`], production);
  for (const [names, says] of [
    ["owner", true],
    ["owner", true],
    ["owner,agent", false],
  ] as const) {
    const { status, stderr } = await olga(names);
    assert.deepEqual([status, stderr.includes("opens no record")], [0, says], stderr);
  }

  for (const state of ["suspended", "removed"]) {
    await change({ state });
    const before = await saved();
    assert.deepEqual(codeOf(await call(ana, "agent,owner")), [1, "data.conflict"], state);
    assert.deepEqual(await saved(), before);
  }
});

test("(S) RFC 38 rule 27: in production with many companies, only the one that is named gets the member", async (t) => {
  const { add, app, name, saved } = await open(t);
  const { control, many } = await switchedToMany(t, app, name);
  const directory = await openDirectory({ ...setup, name: control, max: 1 });
  await directory.add({ id: elsewhere, name: "acme", state: "active", epoch: 1 });
  const early = "019b0000-0000-7000-8000-0000000000bb";
  await directory.add({ id: early, name: "birch", state: "provisioning", epoch: 1 }).finally(directory.close);
  const call = (...more: string[]) => add([`--address=${ana}`, "--json", ...more], { ...many, ...production });
  for (const [options, expected] of [
    [["--roles=owner"], [3, "cli.missing_value"]],
    [
      ["--roles=owner", "--workspace=birch"],
      [1, "workspace.not_found"],
    ],
    [
      ["--roles=owner", "--workspace=nowhere"],
      [1, "workspace.not_found"],
    ],
    [
      ["--roles=owner,boss", "--workspace=acme"],
      [1, "input.invalid"],
    ],
  ] as const) {
    assert.deepEqual(codeOf(await call(...options)), expected, options.join(" "));
  }
  const all = () => Promise.all([saved(), saved(elsewhere), saved(early)]);
  assert.deepEqual(await all(), [empty, empty, empty]);
  const { member } = resultIn(await call("--roles=owner,lead", "--workspace=acme"));
  const [first, second, third] = await all();
  assert.deepEqual([first, third], [empty, empty]);
  assert.deepEqual(
    [second.members.map(({ id }) => `member:${id}`), second.roles.map(([, role]) => role)],
    [[member], ["lead", "owner"]],
  );
});

test("(S) RFC 26 rule 15: a wrong password and a lost connection do not show the address", async (t) => {
  const { add, name, saved } = await open(t);
  const { port } = await line(t, (sent, cut) => {
    // While it looks for the address.
    if (/sys_user\W/iu.test(sent)) {
      cut();
    }
  });
  for (const more of [{ DB_PASSWORD: "geheim-1" }, addressOf(name, port)]) {
    const { status, stdout, stderr } = await add([`--address=${ana}`, "--roles=owner"], more);
    assert.deepEqual([status, stdout.split("\n", 1), stderr], [1, ["error database.unavailable"], ""], stdout);
    assert.doesNotMatch(stdout, /ana@|geheim/u);
  }
  assert.deepEqual(await saved(), empty, engine);
});
