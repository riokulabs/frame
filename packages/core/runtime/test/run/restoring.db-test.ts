// A running app before and after a migration: a record that comes back from the trash, and one that is found by another text.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { readHistory } from "@unpublished/database";
import { expandApp } from "@unpublished/runtime";
import { ana, kim, started, tom } from "../support/app-with-rest.ts";
import { migrated } from "../support/example-app.ts";
import { engine, setup } from "../support/watched-server.ts";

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

const usual = { personal: false } as const;
const size = { id: "fld_size", name: "size", type: "integer", ...usual };
const code = { id: "fld_code", name: "code", type: "string", ...usual };
const label = { id: "fld_label", name: "label", type: "string", ...usual };
const project = (...fields: readonly object[]) => ({
  ...{ format: 1, id: "col_project", name: "project", plural: "projects", scope: "workspace", fields },
});
const withText = {
  "schema/project.json": project(size, code),
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    export const lead = defineRole("lead", { grants: ["create", "read", "update"].map((verb) => allow("project." + verb)) });`,
};
/** From another program: SHA-256 of `["fold1","project"]`. */
const folds = "sys_fold1_project_88ca993695";

for (const when of ["between", "at the end"] as const) {
  test(`${engine}: S-027.3 each record is found by its new text, also one from between two texts, contracted ${when}`, async (t) => {
    const app = await started(t, undefined, {}, withText);
    await addMember(app.database, app.workspace, { user: ana, roles: ["lead"], known: ["lead"] });
    const send = async (method: string, path: string, body: object, headers = {}) => {
      const { status, json } = await app.send(method, `/api/v1/projects${path}`, { as: ana, body, headers });
      assert.ok(status !== undefined && status < 300, JSON.stringify(json));
      return json;
    };
    // For an app, contracting removes nothing yet. These are its steps for the text that went.
    const contracted = async () => {
      for (const table of ["project", folds]) {
        await app.sendRaw(`ALTER TABLE ${table} DROP COLUMN code`);
      }
    };
    let running: Awaited<ReturnType<typeof app.start>> = app;
    const release = async (slug: string, fields: readonly object[], answers?: Parameters<typeof migrated>[2]) => {
      running.tell("SIGTERM");
      await running.ended;
      writeFileSync(join(app.folder, "schema/project.json"), JSON.stringify(project(...fields)));
      const past = await readHistory(await migrated(app.folder, slug, answers));
      assert.ok(past.ok);
      const expanded = await expandApp({ database: { ...setup, name: app.name }, history: past.history });
      assert.ok(expanded.ok, JSON.stringify(expanded));
    };

    const { id: old } = await send("POST", "", { size: 1, code: "Zebra" });
    const ref = { collection: { owner: "app", id: "col_project" }, field: { owner: "app", id: "fld_code" } };
    await release("without", [size], { confirm: [{ ...ref, change: "remove" }] });
    if (when === "between") {
      await contracted();
    }
    running = await app.start();
    const { id: between } = await send("POST", "", { size: 2 });
    await release("label", [size, label]);
    running = await app.start();

    const { id: late } = await send("POST", "", { size: 3, label: "Türme" });
    for (const id of [old, between]) {
      await send("PATCH", `/${id}`, { label: "Tür" }, { "If-Match": '"1"' });
    }
    const found = async (value: string) => {
      const where = { field: "label", op: "istartsWith", value };
      const { records } = await send("POST", "/.query", { where, sort: ["size"] });
      return records.map(({ id }: { id: string }) => id);
    };
    assert.deepEqual([await found("TUR"), await found("zebra")], [[old, between, late], []]);
    if (when === "at the end") {
      await contracted();
    }
    assert.deepEqual(await found("TUR"), [old, between, late]);
    const columns =
      await app.sendRaw(`SELECT column_name AS name FROM information_schema.columns WHERE table_name = '${folds}'
      AND table_schema = ${engine === "postgres" ? "current_schema()" : "DATABASE()"}`);
    assert.deepEqual(columns.map(({ name: one }) => one).toSorted(), ["id", "label", "workspace_id"]);
  });
}
