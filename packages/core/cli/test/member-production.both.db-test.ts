// `member add --address` on each server, with a database that counts as production (RFC 38 rules 27 and 29).
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { test } from "node:test";
import { openDirectory } from "@unpublished/database";
import { setup, switchedToMany } from "./support/database-app.ts";
import { ana, ben, elsewhere, empty, openWithPeople, resultIn } from "./support/people.ts";
import type { runBeside } from "./support/program.ts";

const production = { APP__CORE__ENVIRONMENT: "production" };
const codeOf = ({ status, stdout }: Awaited<ReturnType<typeof runBeside>>) => [
  status,
  JSON.parse(stdout).problems[0]?.code,
];

test("(S) RFC 38 rule 27: in production, whoever has an account is in at once, and nobody else", async (t) => {
  const { add, saved, change, user, database, tables, workspace } = await openWithPeople(t);
  const call = (address: string, names: string) =>
    add([`--address=${address}`, `--roles=${names}`, "--json"], production);
  for (const [address, names, expected] of [
    [ben, "core.owner", [2, "cli.invalid_value"]],
    ["geheim", "core.owner", [2, "cli.invalid_value"]],
    [ana, "core.owner,boss", [1, "input.invalid"]],
  ] as const) {
    assert.deepEqual(codeOf(await call(address, names)), expected, address);
  }
  assert.deepEqual(await saved(), empty);

  // Two at the same moment make one member.
  const [one, two] = (await Promise.all([call(ana, "core.owner,lead"), call(ana, "core.owner,lead")])).map(resultIn);
  assert.deepEqual([one.added, two.added].toSorted(), [false, true]);
  assert.equal(one.member, two.member);
  const id = one.member.slice("member:".length);
  const after = {
    members: [{ id, name: null, user_id: user, state: "active", version: 1 }],
    roles: [
      [id, "core.owner"],
      [id, "lead"],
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
  assert.deepEqual(resultIn(await call(ana, "lead,core.owner")), { member: one.member, added: false, given: [] });
  assert.deepEqual(await saved(), after);
  assert.deepEqual(resultIn(await call(ana, "agent")), { member: one.member, added: false, given: ["agent"] });

  // An owner alone opens no record, and the answer says so until there is another role.
  await tables.setPassword(await tables.addUser("olga@example.com"), "a hash");
  const olga = (names: string) => add(["--address=olga@example.com", `--roles=${names}`], production);
  for (const [names, says] of [
    ["core.owner", true],
    ["core.owner", true],
    ["core.owner,agent", false],
  ] as const) {
    const { status, stderr } = await olga(names);
    assert.deepEqual([status, stderr.includes("opens no record")], [0, says], stderr);
  }

  for (const state of ["suspended", "removed"]) {
    await change({ state });
    const before = await saved();
    assert.deepEqual(codeOf(await call(ana, "agent,core.owner")), [1, "data.conflict"], state);
    assert.deepEqual(await saved(), before);
  }
});

test("(S) RFC 38 rule 27: in production with many companies, only the one that is named gets the member", async (t) => {
  const { add, app, name, saved } = await openWithPeople(t);
  const { control, many } = await switchedToMany(t, app, name);
  const directory = await openDirectory({ ...setup, name: control, max: 1 });
  await directory.add({ id: elsewhere, name: "acme", state: "active", epoch: 1 });
  const early = "019b0000-0000-7000-8000-0000000000bb";
  await directory.add({ id: early, name: "birch", state: "provisioning", epoch: 1 }).finally(directory.close);
  const call = (...more: string[]) => add([`--address=${ana}`, "--json", ...more], { ...many, ...production });
  for (const [options, expected] of [
    [["--roles=core.owner"], [3, "cli.missing_value"]],
    [
      ["--roles=core.owner", "--workspace=birch"],
      [1, "workspace.not_found"],
    ],
    [
      ["--roles=core.owner", "--workspace=nowhere"],
      [1, "workspace.not_found"],
    ],
    [
      ["--roles=core.owner,boss", "--workspace=acme"],
      [1, "input.invalid"],
    ],
  ] as const) {
    assert.deepEqual(codeOf(await call(...options)), expected, options.join(" "));
  }
  const all = () => Promise.all([saved(), saved(elsewhere), saved(early)]);
  assert.deepEqual(await all(), [empty, empty, empty]);
  const { member } = resultIn(await call("--roles=core.owner,lead", "--workspace=acme"));
  const [first, second, third] = await all();
  assert.deepEqual([first, third], [empty, empty]);
  assert.deepEqual(
    [second.members.map(({ id }) => `member:${id}`), second.roles.map(([, role]) => role)],
    [[member], ["core.owner", "lead"]],
  );
});
