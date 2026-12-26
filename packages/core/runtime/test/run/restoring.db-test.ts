// Restoring in a running app: over REST, and in an action from code that calls it.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { readHistory } from "@unpublished/database";
import { expandApp } from "@unpublished/runtime";
import { ana, kim, started, tom } from "../support/app-with-rest.ts";
import { migrated } from "../support/example-app.ts";
import { setup } from "../support/watched-server.ts";

const name = { name: "name", type: "string", required: true, personal: false };
const collection = (one: string, more: readonly object[] = []) => ({
  ...{ format: 1, id: `col_${one}`, name: one, plural: `${one}s`, scope: "workspace" },
  fields: [{ id: `fld_${one}_name`, ...name }, ...more],
});
const ofProject = { id: "fld_task_project", name: "project", type: "relation", target: "project", required: true };
const files = {
  "schema/project.json": collection("project"),
  "schema/task.json": collection("task", [{ ...ofProject, onDelete: "cascade", personal: false }]),
  // Kim sees only what is hers, and Tom restores nothing.
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    const verbs = ["create", "read", "delete", "restore"];
    export const lead = defineRole("lead", { grants: [
      ...["project", "task"].map((one) => allow(verbs.map((verb) => one + "." + verb))),
      allow("project.renew"), allow("project.forget") ] });
    export const reader = defineRole("reader", { grants: [allow("project.read"), allow("task.read")] });
    export const guest = defineRole("guest", { grants: [allow("task.restore"), allow(["project.read", "project.restore"], {
      where: ({ record, principal }) => record.createdBy.eq(principal.member) })] });`,
  "actions/project.ts": `import { defineAction, integer, text } from "@unpublished/sdk";
    const about = { summary: "A test", risk: "low", writes: [], input: { project: text({ required: true }) } } as const;
    export const renew = defineAction("project.renew", { ...about, calls: ["project.restore"], output: { version: integer() },
      async run(ctx, { project }) {
        const { version } = await ctx.run("project.restore", { id: project });
        return { version: Number(version) };
      } });
    export const forget = defineAction("project.forget", { ...about, output: {},
      async run(ctx, { project }) { await ctx.run("project.restore", { id: project }); return {}; } });`,
};
const of = { collection: { owner: "app", id: "col_project" } };
const roles = { [ana]: "lead", [tom]: "reader", [kim]: "guest" };
const codeOf = ({ json }: { readonly json: { readonly code?: string } }) => json.code;

test("(S) S-049.3: a project comes back with its tasks over REST and in an action, for whoever may do it", async (t) => {
  const { send, database, workspace } = await started(t, undefined, {}, files);
  for (const [user, role] of Object.entries(roles)) {
    await addMember(database, workspace, { user, roles: [role], known: Object.values(roles) });
  }
  const make = async (one: string, body: object) =>
    String((await send("POST", `/api/v1/${one}s`, { as: ana, body: { name: "A", ...body } })).json.id);
  const project = await make("project", {});
  const task = await make("task", { project });
  const at = `/api/v1/projects/${project}`;
  const restore = (as: string, headers: Readonly<Record<string, string>> = {}) =>
    send("POST", `${at}/restore`, { as, headers });
  /** Without the number of the request. */
  const heard = async (answer: ReturnType<typeof send>) => {
    const { request: _, ...body } = (await answer).json;
    return body;
  };
  assert.equal(codeOf(await restore(ana)), "data.not_found"); // It is not deleted.
  await send("DELETE", at, { as: ana });
  const nobodys = "/api/v1/projects/019b0000-0000-7000-8000-000000000001/restore";
  assert.deepEqual(await heard(restore(kim)), await heard(send("POST", nobodys, { as: kim })));
  assert.equal(codeOf(await restore(kim)), "data.not_found");
  assert.equal(codeOf(await restore(tom)), "access.denied");

  const key = { "Idempotency-Key": '"once"' };
  for (const answer of [await restore(ana, key), await restore(ana, key)]) {
    assert.deepEqual([answer.status, answer.json], [200, { id: project, version: 3 }]);
  }
  assert.equal(codeOf(await restore(ana)), "data.not_found");
  const { json } = await send("GET", `/api/v1/tasks/${task}`, { as: ana });
  assert.deepEqual([json.project, json.version], [project, 3]);

  await send("DELETE", at, { as: ana });
  const call = (what: string) => send("POST", `/api/v1/projects/${what}`, { as: ana, body: { project } });
  assert.equal(codeOf(await call("forget")), "action.undeclared");
  assert.deepEqual((await call("renew")).json, { version: 5 });
  const kinds = await database.read(workspace, async ({ build, rows, workspaceId }) => {
    const query = build
      .selectFrom("sys_change as e")
      .innerJoin("sys_commit as c", "c.id", "e.commit")
      .innerJoin("sys_member as m", "m.id", "c.member")
      .select(["e.kind", "e.version", "c.action", "m.user_id as user"])
      .where("e.workspace_id", "=", workspaceId)
      .where("c.workspace_id", "=", workspaceId)
      .where("m.workspace_id", "=", workspaceId)
      .where("e.record", "=", project)
      .orderBy("e.version");
    const found = await rows(query, { kind: "text", version: "integer", action: "text", user: "id" });
    return found.map(({ kind, version, action, user }) => [kind, Number(version), action, user]);
  });
  assert.deepEqual(kinds, [
    ["create", 1, "project.create", ana],
    ["delete", 2, "project.delete", ana],
    ["restore", 3, "project.restore", ana],
    ["delete", 4, "project.delete", ana],
    ["restore", 5, "project.renew", ana],
  ]);
});

test("(S) S-049.3: a project that was deleted before a migration comes back with the fields of the new release", async (t) => {
  const field = (one: string, more: object = {}) => ({
    ...name,
    id: `fld_${one}`,
    name: one,
    required: false,
    ...more,
  });
  const withFields = (...fields: readonly object[]) => JSON.stringify({ ...collection("project"), fields });
  const before = { ...files, "schema/project.json": JSON.parse(withFields(field("name"), field("note"))) };
  const app = await started(t, undefined, {}, before);
  await addMember(app.database, app.workspace, { user: ana, roles: ["lead"], known: Object.values(roles) });
  const body = { name: "A", note: "old" };
  const { id } = (await app.send("POST", "/api/v1/projects", { as: ana, body })).json;
  await app.send("DELETE", `/api/v1/projects/${id}`, { as: ana });
  app.tell("SIGTERM");
  await app.ended;

  writeFileSync(join(app.folder, "schema/project.json"), withFields(field("name"), field("code", { required: true })));
  const at = (one: string) => ({ ...of, field: { owner: "app", id: `fld_${one}` } });
  await migrated(app.folder, "second", {
    confirm: [{ ...at("note"), change: "remove" }],
    fill: [{ ...at("code"), value: "C1" }],
  });
  const past = await readHistory(app.folder);
  assert.ok(past.ok);
  // No app does this by itself: it waits until somebody has.
  const expanded = await expandApp({ database: { ...setup, name: app.name }, history: past.history });
  assert.ok(expanded.ok, JSON.stringify(expanded));
  await app.start();
  const answer = await app.send("POST", `/api/v1/projects/${id}/restore`, { as: ana });
  assert.deepEqual([answer.status, answer.json], [200, { id, version: 3 }]);
  const { json } = await app.send("GET", `/api/v1/projects/${id}`, { as: ana });
  assert.deepEqual([json.name, json.code, "note" in json], ["A", "C1", false]);
});
