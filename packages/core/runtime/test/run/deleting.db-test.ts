// Deleting in a running app: as an action over REST, in a route, in a service and in an action from code.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { ana, kim, started, stranger, tom } from "../support/app-with-rest.ts";

const name = { name: "name", type: "string", required: true, personal: false };
const collection = (one: string, more: readonly object[] = []) => ({
  ...{ format: 1, id: `col_${one}`, name: one, plural: `${one}s`, scope: "workspace" },
  fields: [{ id: `fld_${one}_name`, ...name }, ...more],
});
const ofProject = (one: string, onDelete: string) =>
  collection(
    one,
    [...[{ id: `fld_${one}_project`, name: "project", type: "relation", target: "project", required: true }]].map(
      (field) => ({ ...field, onDelete, personal: false }),
    ),
  );
const files = {
  "schema/project.json": collection("project"),
  "schema/task.json": ofProject("task", "cascade"),
  "schema/invoice.json": ofProject("invoice", "restrict"),
  // Kim sees and deletes only what is hers, and Tom only reads. Only Ana sees invoices.
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    const own = { where: ({ record, principal }) => record.createdBy.eq(principal.member) } as const;
    const codes = ["project.wipe", "project.tidy", "project.note", "project.outer", "project.forget", "project.drop", "project.wait"];
    export const lead = defineRole("lead", { grants: [
      ...["project", "task", "invoice"].map((one) => allow([one + ".create", one + ".read", one + ".update", one + ".delete"])),
      ...codes.map((right) => allow(right)) ] });
    export const reader = defineRole("reader", { grants: [allow("project.read"), allow("task.read")] });
    export const guest = defineRole("guest", { grants: [
      allow("project.create"), allow("task.delete"), allow(["project.read", "project.delete"], own) ] });`,
  "hooks/keep.ts": `import { defineHook, refuse } from "@unpublished/sdk";
    export const keep = defineHook("app.keep", { on: "project.delete", at: "before", async run(ctx, { input }: any) {
      const { name } = await ctx.data.project.get(input.id);
      if (name === "Kept") refuse("This project is kept.");
    } });
    export const look = defineHook("app.look", { on: "project.note", at: "before", async run(ctx, { input }: any) {
      await ctx.data.project.get(input.project);
      console.log("hook is waiting");
      await new Promise((goOn) => process.once("goOn" as never, goOn));
    } });`,
  "services/projects.ts": `import { service } from "@unpublished/sdk";
    export const projects = service("projects", ({ data }) => ({ drop: (id: string) => data.project.delete(id) }));`,
  "actions/project.ts": `import { defineAction, id, target, text } from "@unpublished/sdk";
    const about = { summary: "A test", risk: "low", input: { project: target("project") } } as const;
    export const wipe = defineAction("project.wipe", { ...about, writes: ["project"], output: { project: id("project") },
      async run(ctx, { project }) {
        await ctx.data.project.delete(project);
        return { project };
      } });
    export const note = defineAction("project.note", { ...about, output: {}, writes: [],
      input: { project: text({ required: true }) }, run: async () => ({}) });
    export const tidy = defineAction("project.tidy", { ...about, output: {}, writes: ["project"], calls: ["project.note"],
      input: { project: text({ required: true }) }, // A text, so nobody locks the project before.
      async run(ctx, { project }) {
        await ctx.run("project.note", { project });
        await ctx.data.project.delete(project);
        return {};
      } });
    export const outer = defineAction("project.outer", { ...about, output: {}, writes: [], calls: ["project.delete"],
      async run(ctx, { project }) {
        await ctx.run("project.delete", { id: project });
        return {};
      } });
    export const forget = defineAction("project.forget", { ...about, output: {}, writes: [],
      async run(ctx, { project }) {
        await ctx.data.project.delete(project).catch(() => {});
        return {};
      } });`,
  "routes/projects.ts": `import { id, load, route } from "@unpublished/sdk";
    import { projects } from "../services/projects.ts";
    const params = { project: id("project") };
    export const drop = route("POST /projects/:project/drop", { writes: ["project"], action: "project.drop", params,
      async handle({ params, use }) { await use(projects).drop(params.project); return { dropped: true }; } });
    export const wait = route("POST /projects/:project/wait", { writes: ["project"], action: "project.wait", // Its ID is a text, so nobody locks the project before.
      load: [load("found", { params: ["project"], get: async ({ params, data }) => {
        const found = await data.project.get(params.project);
        console.log("waiting");
        await new Promise((goOn) => process.once("goOn" as never, goOn));
        return found;
      } })],
      async handle({ data, found }: any) { await data.project.delete(found.id); return { dropped: true }; } });`,
};
const codeOf = ({ json }: { readonly json: { readonly code?: string } }) => json.code;
const roles = { [ana]: "lead", [tom]: "reader", [kim]: "guest" };

async function company(t: TestContext) {
  const app = await started(t, undefined, {}, files);
  for (const [user, role] of Object.entries(roles)) {
    await addMember(app.database, app.workspace, { user, roles: [role], known: Object.values(roles) });
  }
  const make = async (one: string, body: object, as: string = ana) => {
    const { json, status } = await app.send("POST", `/api/v1/${one}s`, { as, body: { name: "A", ...body } });
    assert.equal(status, 201, JSON.stringify(json));
    return String(json.id);
  };
  const remove = (id: string, as: string | undefined = ana, headers: Readonly<Record<string, string>> = {}) =>
    app.send("DELETE", `/api/v1/projects/${id}`, { as, headers });
  const call = (id: string, what: string, headers: Readonly<Record<string, string>> = {}) =>
    app.send("POST", `/api/v1/projects/${id}/${what}`, { as: ana, headers });
  /** A route of the app stands at the address that it names. */
  const visit = (id: string, what: string) => app.send("POST", `/projects/${id}/${what}`, { as: ana });
  /** The IDs of all projects, and the actions that deleted something. */
  const left = () =>
    app.database.read(app.workspace, async ({ build, rows, workspaceId }) => {
      const projects = build.selectFrom("project").select("id").where("workspace_id", "=", workspaceId).orderBy("id");
      const commits = build
        .selectFrom("sys_commit as c")
        .innerJoin("sys_member as m", "m.id", "c.member")
        .select(["c.action", "c.cause", "m.user_id as user"])
        .where("c.workspace_id", "=", workspaceId)
        .where("m.workspace_id", "=", workspaceId)
        .where("c.action", "not like", "%.create")
        .where("c.action", "not like", "core.%");
      return {
        projects: (await rows(projects, { id: "id" })).map(({ id }) => id),
        commits: (await rows(commits, { action: "text", cause: "text", user: "id" }))
          .map(({ action, cause, user }) => [action, cause, user].join(" "))
          .sort(),
      };
    });
  return { ...app, make, remove, call, visit, left };
}

test("(S) S-049.3: DELETE answers with the ID alone, and whoever may not do it hears nothing of the record", async (t) => {
  const { make, remove, left, send } = await company(t);
  const [first, billed, kept, hers] = [
    await make("project", {}),
    await make("project", {}),
    await make("project", { name: "Kept" }),
    await make("project", {}, kim),
  ];
  await make("task", { project: first });
  await make("invoice", { project: billed });
  const before = await left();
  /** Without the number of the request. */
  const heard = async (answer: ReturnType<typeof remove>) => {
    const { status, json } = await answer;
    const { request: _, ...body } = json;
    return [status, body];
  };
  const nobodys = await heard(remove("019b0000-0000-7000-8000-000000000001", kim));
  assert.deepEqual([nobodys[0], codeOf(await remove(first, kim))], [404, "data.not_found"]);
  assert.deepEqual(await heard(remove(first, kim)), nobodys);
  assert.equal(codeOf(await remove(first, tom)), "access.denied");
  assert.equal(codeOf(await remove(first, stranger)), codeOf(await send("GET", "/api/v1/projects", { as: stranger })));
  assert.equal(codeOf(await remove(first, ana, { "If-Match": '"7"' })), "data.version_conflict");
  assert.equal(codeOf(await remove(kept)), "action.refused");
  const inUse = await remove(billed);
  assert.deepEqual([codeOf(inUse), inUse.json.title], ["data.in_use", "A record of invoice points to this one."]);
  assert.deepEqual(await left(), before);

  const key = { "Idempotency-Key": '"once"' };
  for (const answer of [await remove(first, ana, key), await remove(first, ana, key)]) {
    assert.deepEqual([answer.status, answer.json, answer.headers["etag"]], [200, { id: first }, undefined]);
  }
  assert.equal(codeOf(await remove(first)), "data.not_found");
  assert.equal((await remove(hers, kim)).status, 200);
  assert.deepEqual(await left(), {
    projects: [billed, kept].toSorted(),
    commits: [`project.delete request ${ana}`, `project.delete request ${kim}`].toSorted(),
  });
});

test("(S) S-049.3: a route, its service and an action from code delete a project with its tasks", async (t) => {
  const { make, call, visit, left, send, said, tell, output } = await company(t);
  const ids = [await make("project", {}), await make("project", {}), await make("project", {})] as const;
  const [wiped, called, dropped] = ids;
  for (const project of ids) {
    await make("task", { project });
  }
  // The definition does not name it, so catching the error saves nothing either.
  assert.equal(codeOf(await call(wiped, "forget")), "action.undeclared");
  assert.deepEqual((await left()).projects, ids.toSorted());
  // The same answer twice for the same key, although the project is gone by then.
  for (const _ of ["first", "again"]) {
    assert.deepEqual((await call(wiped, "wipe", { "Idempotency-Key": '"wipe"' })).json, { project: wiped });
  }
  assert.equal((await call(called, "outer")).status, 204);
  assert.deepEqual((await visit(dropped, "drop")).json, { dropped: true });
  const { projects, commits } = await left();
  assert.deepEqual([projects, commits], [[], ["drop", "outer", "wipe"].map((one) => `project.${one} request ${ana}`)]);
  assert.deepEqual((await send("GET", "/api/v1/tasks", { as: ana })).json.records, []);

  // What the route loaded was changed by somebody else before its own code goes on.
  const late = await make("project", {});
  const waiting = visit(late, "wait");
  await said("waiting");
  const change = { as: ana, headers: { "If-Match": '"1"' }, body: { name: "B" } };
  assert.equal((await send("PATCH", `/api/v1/projects/${late}`, change)).status, 200);
  tell("goOn");
  assert.equal(codeOf(await waiting), "data.version_conflict", JSON.stringify(output));
  assert.deepEqual((await left()).projects, [late]);

  // A hook that stands before a called action read it.
  const tidying = send("POST", "/api/v1/projects/tidy", { as: ana, body: { project: late } });
  await said("hook is waiting");
  const next = { as: ana, headers: { "If-Match": '"2"' }, body: { name: "C" } };
  assert.equal((await send("PATCH", `/api/v1/projects/${late}`, next)).status, 200);
  tell("goOn");
  assert.equal(codeOf(await tidying), "data.version_conflict", JSON.stringify(output));
  assert.deepEqual((await left()).projects, [late]);
});

test("S-049.3: the next page is there, also if the last record of the page before was deleted", async (t) => {
  const { make, remove, send } = await company(t);
  for (const one of ["a", "b", "c"]) {
    await make("project", { name: one });
  }
  const page = async (after?: string) => {
    const question = new URLSearchParams({ sort: "name", limit: "1", ...(after !== undefined && { after }) });
    const { json } = await send("GET", `/api/v1/projects?${question}`, { as: ana });
    return { ...json, names: json.records?.map((one: { readonly name: string }) => one.name) };
  };
  const first = await page();
  assert.deepEqual(first.names, ["a"], JSON.stringify(first));
  await remove(first.records[0].id);
  assert.deepEqual((await page(first.next)).names, ["b"]);
});
