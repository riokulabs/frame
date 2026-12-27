// For whom a command acts, on each server (RFC 26 rules 36 to 38). No command takes `--as` yet, so these ask the function,
// and the runner of an app with what it gives.
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { roleStore } from "@unpublished/data";
import { openDatabase } from "@unpublished/database";
import { openApp, prepareApp } from "@unpublished/runtime";
import { actsFor } from "../src/as.ts";
import { addressOf, appAfter, setup } from "./support/database-app.ts";

const packages = join(import.meta.dirname, "../../../../node_modules/@unpublished");
const uuid = (last: string) => `019b0000-0000-7000-8000-${last.padStart(12, "0")}`;
const [acme, birch, nobody] = [uuid("aa"), uuid("bb"), uuid("cc")];
const development = { mode: "development" } as const;

/** An app with a role that makes customers, and one that only reads them. */
async function desk(t: TestContext) {
  const { app, name } = await appAfter(t, "resolve", "migrate", "expand");
  symlinkSync(packages, join(app, "node_modules/@unpublished"));
  mkdirSync(join(app, "access"));
  writeFileSync(
    join(app, "access/roles.mjs"), // Node.js has looked for a package.json here already, and remembers that there is none.
    `import { allow, defineRole } from "@unpublished/sdk";
export const agent = defineRole("agent", { grants: [allow("customer.read"), allow("customer.create")] });
export const reader = defineRole("reader", { grants: [allow("customer.read")] });
`,
  );
  const prepared = await prepareApp(app, { ...addressOf(name), APP__CORE__ENVIRONMENT: "development" });
  assert.ok(prepared.ok, JSON.stringify(prepared));
  const reports: unknown[] = [];
  const { runner, close } = await openApp(prepared.value, {
    database: { ...setup, name },
    principalsOf: roleStore.principalsOf,
    report: (entry) => reports.push(entry),
  });
  t.after(close);
  const database = await openDatabase({ ...setup, name, max: 1 });
  t.after(() => database.close());
  const add = (workspace: string, role: string) =>
    addMember(database, workspace, { roles: [role], known: ["agent", "reader"] });
  /** Makes a customer for the one that `as` names, as a command would. */
  const create = async (as: string) => {
    const read = actsFor(as, development);
    assert.ok(read.ok);
    const { asker } = read;
    const request = { workspaceId: acme, asker, action: "customer.create", input: { name: "Acme" } } as const;
    const answer = await runner.runAction({ ...request, cause: "command" });
    return answer.ok ? "done" : answer;
  };
  /** Without the entries of `addMember`. */
  const history = () =>
    database.read(acme, async ({ build, rows, workspaceId }) => {
      const inWorkspace = build.selectFrom("sys_commit").where("workspace_id", "=", workspaceId);
      const all = inWorkspace.where("action", "!=", "core.role.give");
      const shape = { action: "text", cause: "text", member: "id" } as const;
      return (await rows(all.select(["action", "cause", "member"]).orderBy("id"), shape)).map((row) => ({ ...row }));
    });
  return { database, add, create, history, reports };
}
const denied = "access.denied";
const codeOf = (answer: Awaited<ReturnType<Awaited<ReturnType<typeof desk>>["create"]>>) =>
  answer === "done" ? answer : answer.code;

test("RFC 26 rule 37: a command does what the member may do, and the history has the member and the cause", async (t) => {
  const { add, create, history, reports } = await desk(t);
  const [olga, reader] = [await add(acme, "agent"), await add(acme, "reader")];
  assert.equal(await create(`member:${olga}`), "done");
  assert.equal(codeOf(await create(`member:${reader}`)), denied);
  assert.deepEqual(await history(), [{ action: "customer.create", cause: "command", member: olga }]);
  assert.deepEqual(reports, []);
});

test("(S) RFC 26 rule 37: a member of another workspace gets the same answer as one that nobody has", async (t) => {
  const { add, create, history } = await desk(t);
  const other = await create(`member:${await add(birch, "agent")}`);
  assert.equal(codeOf(other), denied);
  assert.deepEqual(other, await create(`member:${nobody}`));
  assert.deepEqual(await history(), []);
});

test("(S) RFC 26 rule 37: a member who is not active any more, or who lost the role, is refused at the next call", async (t) => {
  const { database, add, create, history } = await desk(t);
  const [olga, ben] = [await add(acme, "agent"), await add(acme, "agent")];
  assert.deepEqual([await create(`member:${olga}`), await create(`member:${ben}`)], ["done", "done"]);
  await database.transaction(acme, async ({ build, run, workspaceId }) => {
    const members = build.updateTable("sys_member").set({ state: "inactive" });
    await run(members.where("workspace_id", "=", workspaceId).where("id", "=", olga));
    await run(build.deleteFrom("sys_member_role").where("workspace_id", "=", workspaceId).where("member_id", "=", ben));
  });
  assert.deepEqual([codeOf(await create(`member:${olga}`)), codeOf(await create(`member:${ben}`))], [denied, denied]);
  assert.equal((await history()).length, 2);
});
