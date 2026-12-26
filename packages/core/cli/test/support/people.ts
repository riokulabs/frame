// An app in which somebody has signed up, for the tests of `member add --address`.
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { makeDefaultWorkspace } from "@unpublished/control-plane";
import { accountsOf, openDatabase, openDirectory } from "@unpublished/database";
import { scheduleTimes } from "@unpublished/runtime";
import { addressOf, appAfter, setup } from "./database-app.ts";
import { runBeside } from "./program.ts";

const packages = join(import.meta.dirname, "../../../../../node_modules/@unpublished");
const roles = `import { allow, defineRole } from "@unpublished/sdk";
export const agent = defineRole("agent", { grants: [allow("customer.read")] });
export const lead = defineRole("lead", { grants: [allow("customer.read")] });
`;
export const [ana, ben] = ["ana@example.com", "ben@example.com"];
export const elsewhere = "019b0000-0000-7000-8000-0000000000aa";

/** An app with its workspace, in which Ana has signed up, and Ben has only asked to. */
export async function openWithPeople(t: TestContext) {
  const { app, name } = await appAfter(t, "resolve", "migrate", "expand");
  writeFileSync(join(app, "package.json"), JSON.stringify({ name: "desk", private: true, type: "module" }));
  symlinkSync(packages, join(app, "node_modules/@unpublished"));
  mkdirSync(join(app, "access"));
  writeFileSync(join(app, "access/roles.ts"), roles);
  const directory = await openDirectory({ ...setup, name, max: 1 });
  t.after(directory.close);
  const workspace = await makeDefaultWorkspace(directory, "one", scheduleTimes);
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
export const empty = { members: [], roles: [], access: [] };
export function resultIn({ status, stdout, stderr }: Awaited<ReturnType<typeof runBeside>>) {
  assert.deepEqual([status, stderr], [0, ""], stdout);
  return JSON.parse(stdout).result;
}
