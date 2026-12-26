// `member add --address` on each server: the real program, as a process of its own (RFC 38 rule 25). That the person gets in
// with it: tests/member-address.db-test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { openDirectory } from "@unpublished/database";
import { addressOf, engine, line, setup, switchedToMany } from "./support/database-app.ts";
import { ana, ben, elsewhere, empty, openWithPeople, resultIn } from "./support/people.ts";

const again = "This person was a member already, with these roles. Nothing has changed.\n";

test("RFC 38 rule 25: whoever signed up becomes a member once, however the address is written, and later gets the roles that they lack", async (t) => {
  const { add, user, saved, change } = await openWithPeople(t);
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
  const { add, saved } = await openWithPeople(t);
  const call = [`--address=${ana}`, "--roles=agent", "--json"];
  const results = (await Promise.all([add(call), add(call)])).map(resultIn);
  assert.deepEqual(results.map(({ added }) => added).toSorted(), [false, true]);
  const { members, roles: given, access } = await saved();
  assert.deepEqual([members.map(({ id }) => `member:${id}`), given.length, access], [[results[0].member], 1, [1]]);
  assert.equal(results[1].member, results[0].member);
});

test("RFC 35 rule 32: a member of one workspace is a new one in another", async (t) => {
  const { add, app, name, saved } = await openWithPeople(t);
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
  const { add, saved } = await openWithPeople(t);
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

test("(S) RFC 26 rule 15: a wrong password and a lost connection do not show the address", async (t) => {
  const { add, name, saved } = await openWithPeople(t);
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
