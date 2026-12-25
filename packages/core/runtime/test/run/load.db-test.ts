// `load` gives many routes the same record before their code, with the rights of that code, and it only reads.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { addMember } from "@unpublished/control-plane";
import { ana, codeOf, kim, started, tom } from "../support/app-with-rest.ts";

const files = {
  "schema/project.json": {
    ...{ format: 1, id: "col_project", name: "project", plural: "projects", scope: "workspace" },
    fields: [
      { id: "fld_project_name", name: "name", type: "string", required: true, personal: false },
      { id: "fld_project_note", name: "note", type: "string", personal: false },
    ],
  },
  "app.config.json": { app: "helpdesk", plugins: ["@unpublished/edge-rest", "survey"] },
  // Ana may do everything, Tom does not see the notes, and Kim sees only what is hers.
  "access/roles.ts": `import { allow, defineRole, except } from "@unpublished/sdk";
    const own = { where: ({ record, principal }) => record.createdBy.eq(principal.member) } as const;
    const all = ["project.create", "project.read", "project.pay", "project.rename", "project.spoil"];
    export const lead = defineRole("lead", { grants: all.map((right) => allow(right)) });
    export const worker = defineRole("worker", { grants: [allow("project.read", { fields: except("note") })] });
    export const guest = defineRole("guest", { grants: [allow("project.create"), allow("project.read", own)] });
    export const reader = defineRole("reader", { grants: [allow("project.read")] });`,
  "node_modules/survey/package.json": { type: "module" },
  "node_modules/survey/plugin.manifest.json": {
    ...{ format: 1, key: "survey", module: "./index.js", routes: [{ name: "GET /survey/:project" }] },
  },
  "node_modules/survey/index.js": `import { definePlugin, load, route } from "@unpublished/sdk";
    const project = load("project", { params: ["project"], get: ({ params, data }) => data.project.get(params.project) });
    export default definePlugin({ key: "survey", contributes: [
      route("GET /survey/:project", { load: [project], handle: ({ project }) => [project.name] }) ] });`,
  "routes/projects.ts": `import { id, load, route, service, string } from "@unpublished/sdk";
    const project = load("project", {
      params: ["project"], get: ({ params, data }) => data.project!.get(params.project),
    });
    let runs = 0;
    const shown = (record: any) => {
      runs += 1;
      try { return [record.name, record.note]; } catch (error: any) { return [record.name, error.code]; }
    };
    const params = { project: id("project") };
    export const loaded = route("GET /loaded/:project", { params, load: [project], handle: ({ project }) => shown(project) });
    export const plain = route("GET /plain/:project", {
      params, handle: async ({ params, data }) => shown(await data.project!.get(params.project)),
    });
    export const asRole = route("GET /as-role/:project", {
      runsAs: "reader", params: { project: id("project", { asRole: true }) }, load: [project],
      handle: ({ project }) => shown(project),
    });
    export const open = route("GET /open/:project", { from: "anyone", load: [project], handle: ({ project }) => shown(project) });
    export const counted = route("GET /runs", { handle: () => [runs] });

    export const writer = service("writer", ({ data }) => ({ add: () => data.project!.create({ name: "By a load" }) }));
    const spoiling = load("added", { get: ({ use }) => use(writer).add() });
    export const spoil = route("POST /spoil", {
      writes: ["project"], action: "project.spoil", load: [spoiling], handle: () => shown({ name: "ran" }),
    });

    const both = Promise.withResolvers<void>();
    let loadedNow = 0;
    const together = load("project", { params: ["project"], async get({ params, data }) {
      const found = await data.project!.get(params.project);
      if (++loadedNow === 2) both.resolve();
      await both.promise;
      return found;
    } });
    export const pay = route("POST /pay/:project", {
      writes: ["project"], action: "project.pay", load: [together],
      async handle({ project, data }) {
        const now = await data.project.get(project.id, { lock: true });
        if (now.note !== null) return ["paid before", project.note];
        await data.project.update(project.id, { note: "paid" });
        return ["paid", project.note];
      },
    });
    export const rename = route("POST /rename/:project", {
      writes: ["project"], action: "project.rename", load: [project], body: { how: string({ required: true }) },
      async handle({ project, body, data }) {
        console.log("waiting " + body.how);
        await new Promise((goOn) => process.once("goOn" as never, goOn));
        await data.project.update(project.id, { note: "mine" }, body.how === "with" ? { version: project.version } : {});
        return ["renamed"];
      },
    });`,
};
const roles = { [ana]: "lead", [tom]: "worker", [kim]: "guest" };

async function company(t: TestContext) {
  const app = await started(t, undefined, {}, files);
  for (const [user, role] of Object.entries(roles)) {
    await addMember(app.database, app.workspace, { user, roles: [role], known: Object.values(roles) });
  }
  const make = async (name: string, more: object = {}) =>
    String((await app.send("POST", "/api/v1/projects", { as: ana, body: { name, ...more } })).json.id);
  const notes = () =>
    app.database.read(app.workspace, async ({ build, rows }) => {
      const query = build.selectFrom("project").select(["name", "note"]).where("workspace_id", "=", app.workspace);
      return (await rows(query.orderBy("name"), { name: "text", note: "text" })).map(({ name, note }) => [name, note]);
    });
  return { ...app, make, notes };
}

/** The end of a transaction goes out after the answer, and would count for the next request. */
async function untilQuiet(statements: () => number): Promise<void> {
  for (let seen = -1; seen !== statements(); ) {
    seen = statements();
    await pause(50);
  }
}

test("(S) a load finds what the code of its route may see, a hidden record is as one that is not there, and it asks once", async (t) => {
  const { send, make, link, statements } = await company(t);
  const harbor = await make("Harbor", { note: "7" });
  const get = (as: string, path: string, project = harbor) => send("GET", `/${path}/${project}`, { as });
  assert.deepEqual((await get(ana, "loaded")).json, ["Harbor", "7"]);
  assert.deepEqual((await get(tom, "loaded")).json, ["Harbor", "access.field_denied"]);
  const missing = [await get(kim, "loaded"), await get(ana, "loaded", harbor.replace(/....$/u, "0000"))];
  assert.deepEqual(missing.map(codeOf), Array(2).fill([404, "data.not_found"]));
  assert.deepEqual((await send("GET", "/runs", { as: ana })).json, [2], "no code ran after a load that found nothing");

  // The same load: with a role, without anybody who asks, and in a plugin that may not read projects.
  assert.deepEqual((await get(kim, "as-role")).json, ["Harbor", "7"]);
  const open = await send("GET", `/open/${harbor}`, { headers: await link() });
  assert.deepEqual(codeOf(open), [403, "access.denied"]);
  assert.deepEqual(codeOf(await get(ana, "survey")), [404, "data.not_found"]);

  const fewest = async (path: string) => {
    const taken: number[] = [];
    for (let time = 0; time < 5; time += 1) {
      await untilQuiet(statements);
      const before = statements();
      assert.equal((await get(ana, path)).status, 200);
      await untilQuiet(statements);
      taken.push(statements() - before);
    }
    return Math.min(...taken); // The app has something of its own to ask now and then.
  };
  assert.equal(await fewest("loaded"), await fewest("plain"));
});

test("(S) in a route that changes something, a load changes nothing, and nobody decides by what it gave", async (t) => {
  const { send, make, notes, said, tell } = await company(t);
  const harbor = await make("Harbor");
  const change = (path: string, body?: object) => send("POST", `/${path}`, { as: ana, ...(body && { body }) });
  assert.equal((await change("spoil")).status, 500);
  assert.deepEqual((await send("GET", "/runs", { as: ana })).json, [0]);
  assert.deepEqual(await notes(), [["Harbor", null]]);

  // Both have loaded the project before one of them pays. The code reads it again, with a lock.
  const paid = (await Promise.all([change(`pay/${harbor}`), change(`pay/${harbor}`)])).map(({ json }) => json);
  assert.deepEqual(paid.sort(), [
    ["paid before", null],
    ["paid", null],
  ]);

  // Somebody else changes the project after it was loaded.
  const refusals = { with: [412, "data.version_conflict"], without: [428, "data.version_required"] };
  for (const [how, refusal] of Object.entries(refusals)) {
    const other = await make(how);
    const late = change(`rename/${other}`, { how });
    await said(`waiting ${how}\n`);
    assert.deepEqual((await change(`pay/${other}`)).json, ["paid", null]);
    tell("goOn");
    assert.deepEqual(codeOf(await late), refusal);
  }
  assert.deepEqual(await notes(), [
    ["Harbor", "paid"],
    ["with", "paid"],
    ["without", "paid"],
  ]);
});
