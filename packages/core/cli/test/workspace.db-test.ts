// An app with many companies from its first day: the real program, as a process of its own.
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { openDatabase, openDirectory, tokenKeysOf } from "@unpublished/database";
import { addressOf, appAfter, setup } from "./support/database-app.ts";
import { runBeside } from "./support/program.ts";
import { production, start } from "./support/starting.ts";

const packages = join(import.meta.dirname, "../../../../node_modules/@unpublished");

test("(S) companies are made, get members and keys in the right database, and with one company nothing goes on beside them", async (t) => {
  const { app, name } = await appAfter(t, "resolve", "migrate");
  const { name: control } = await appAfter(t);
  writeFileSync(join(app, "package.json"), JSON.stringify({ name: "desk", version: "1.0.0", type: "module" }));
  symlinkSync(packages, join(app, "node_modules/@unpublished"));
  mkdirSync(join(app, "access"));
  writeFileSync(
    join(app, "access/roles.ts"),
    `import { allow, defineRole } from "@unpublished/sdk";
export const lead = defineRole("lead", { grants: [allow("customer.read")] });`,
  );
  const one = { ...addressOf(name), APP__CORE__ENVIRONMENT: "development" };
  const many = { ...one, APP__CORE__WORKSPACES: "many", APP__CORE__CONTROL_DATABASE_NAME: control };
  /** The first line for a person, or the result. */
  const say = async (variables: Record<string, string>, ...args: string[]) => {
    const { status, stdout } = await runBeside(app, [...args, "--json"], variables);
    const { ok, result, problems } = JSON.parse(stdout);
    assert.equal(ok, status === 0);
    return ok ? result : problems.map(({ code }: { code: string }) => code);
  };
  const create = (...word: string[]) => say(many, "workspace", "create", ...word);

  assert.deepEqual(await create("acme"), ["migration.not_applied"]);
  assert.equal((await say(many, "migrate", "expand")).done.length, 1);
  const [acme, birch] = [await create("acme"), await create("birch")];
  assert.deepEqual([acme.name, birch.name], ["acme", "birch"]);
  assert.deepEqual(
    [await create("acme"), await create("Acme"), await create()],
    [["workspace.exists"], ["workspace.invalid_name"], ["cli.missing_value"]],
  );

  await say(many, "member", "add", "--roles=lead", "--workspace=acme");
  assert.deepEqual(await say(many, "member", "add", "--roles=lead", "--workspace=cedar"), ["workspace.not_found"]);
  assert.equal((await say(many, "key", "new", "tokens")).stopped, null);
  const read = async <T>(database: string, work: (open: Awaited<ReturnType<typeof openDatabase>>) => Promise<T>) => {
    const open = await openDatabase({ ...setup, name: database, max: 1 });
    return work(open).finally(() => open.close());
  };
  const membersOf = (id: string) =>
    read(name, (open) =>
      open.read(id, ({ build, rows }) =>
        rows(build.selectFrom("sys_member").select("id").where("workspace_id", "=", id), { id: "id" }),
      ),
    );
  assert.deepEqual([(await membersOf(acme.id)).length, (await membersOf(birch.id)).length], [1, 0]);
  const keysIn = async (database: string) => (await read(database, (open) => tokenKeysOf(open, true))).length;
  assert.deepEqual([await keysIn(control), await keysIn(name)], [2, 0]);

  const { name: wrong } = await appAfter(t);
  assert.deepEqual(await say({ ...many, APP__CORE__CONTROL_DATABASE_NAME: wrong }, "workspace", "create", "cedar"), [
    "workspace.list_elsewhere",
  ]);

  // The commands work, but no server answers for several companies yet.
  const { APP__CORE__ENVIRONMENT: _, ...onServer } = many;
  const refused = await start(app, { ...onServer, ...production });
  assert.match(refused.stderr, /^error settings\.invalid_value\n {2}This release cannot serve several companies yet/mu);

  for (const args of [
    ["migrate", "expand"],
    ["workspace", "create", "cedar"],
    ["member", "add", "--roles=lead"],
    ["key", "new", "tokens"],
  ]) {
    assert.deepEqual(await say(one, ...args), ["workspace.list_elsewhere"], args.join(" "));
  }
  const directory = await openDirectory({ ...setup, name, max: 1 });
  assert.deepEqual(await directory.list().finally(directory.close), [], "no second default");
  assert.equal(await keysIn(name), 0);

  const other = await appAfter(t, "resolve", "migrate", "expand");
  const { stdout } = await runBeside(other.app, ["workspace", "create", "acme"], addressOf(other.name));
  assert.match(stdout, /^error workspace\.only_one\n/u);
});
