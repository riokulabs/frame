// A route with `writes`: all of it is saved or nothing, for whoever may do it, and only at its own address.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { ana, codeOf, kim, started, tom } from "../support/app-with-rest.ts";

const named = { name: "name", type: "string", required: true, personal: false };
const files = {
  "schema/project.json": {
    ...{ format: 1, id: "col_project", name: "project", plural: "projects", scope: "workspace" },
    fields: [
      { id: "fld_project_name", ...named },
      { id: "fld_project_note", name: "note", type: "string", personal: false },
    ],
  },
  // Ana may do everything, Tom only reads, and Kim sees and changes only what is hers.
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    const own = { where: ({ record, principal }) => record.createdBy.eq(principal.member) } as const;
    const changes = ["project.close", "project.fail", "project.swap", "project.pay", "project.hold"];
    export const lead = defineRole("lead", { grants: [
      ...["project.create", "project.read", "project.update", "team.create", "team.read", ...changes].map((right) => allow(right)) ] });
    export const reader = defineRole("reader", { grants: [allow("project.read"), allow("project.stamp")] });
    export const clerk = defineRole("clerk", { grants: [allow("project.read"), allow("project.update")] });
    export const guest = defineRole("guest", { grants: [
      allow("project.create"), allow("project.read", own), allow("project.update", own), allow("project.close") ] });`,
  // A large amount needs a review, whatever the caller says or leaves out.
  "hooks/review.ts": `import { defineHook } from "@unpublished/sdk";
    export const review = defineHook("app.review", { on: "project.pay", at: "before",
      run: (ctx, { input }: any) => input.amount > 1000 ? { input: { ...input, review: true, reason: "large" } } : undefined });`,
  "routes/projects.ts": `import { boolean, id, integer, refuse, reply, route, service, string } from "@unpublished/sdk";
    export const runs = service("runs", ({ data }) => {
      let count = 0;
      return {
        begin() { count += 1; },
        end: (id: string, note: string) => data.project!.update(id, { note: note + count }),
      };
    });
    export const pay = route("POST /pay", {
      writes: ["project"], action: "project.pay",
      query: { reason: string() }, body: { amount: integer({ required: true }), review: boolean() },
      handle: ({ query, body }) => [query.reason ?? null, body.review ?? null],
    });
    export const close = route("POST /projects/:project/close", {
      writes: ["project"], action: "project.close",
      params: { project: id("project") }, body: { note: string({ required: true }) },
      async handle({ params, body, data }) {
        console.log("closing");
        const { note } = await data.project.get(params.project, { lock: true });
        if (note !== null) return ["closed before"];
        await data.project.update(params.project, { note: body.note });
        return ["closed"];
      },
    });
    export const hold = route("POST /projects/:project/hold", {
      writes: ["project"], action: "project.hold", params: { project: id("project") },
      async handle({ params, data }) {
        const { note } = await data.project.get(params.project, { lock: true });
        await data.project.update(params.project, { note: (note ?? "") + "held" });
        console.log("waiting");
        await new Promise((goOn) => process.once("goOn" as never, goOn));
        return ["held"];
      },
    });
    export const fail = route("POST /projects/:project/fail/:how", {
      writes: ["project"], action: "project.fail", params: { project: id("project") },
      async handle({ params, data }): Promise<any> {
        await data.project.update(params.project, { note: "changed" });
        await data.project.create({ name: "New" });
        const ends: Record<string, () => unknown> = {
          throws: () => { throw new Error("no"); },
          response: () => new Response("saved"),
          value: () => () => 1,
          answers: () => reply({ left: 0 }, { status: 409 }),
          status: () => reply("saved", { status: 99 }),
          header: () => reply("saved", { headers: { "Access-Control-Allow-Origin": "*" } }),
          character: () => reply("saved", { headers: { "X-Note": "a\\u0001" } }),
          undeclared: () => data.team.create({ name: "Night" }),
          refuses: () => { void (async () => { await null; refuse("Nobody waits for this."); })(); return "saved"; },
          forgets: () => { void (async () => { await null; throw new Error("late"); })(); return "saved"; },
        };
        return ends[params.how]!();
      },
    });
    export const stamp = route("POST /projects/:project/stamp", {
      writes: ["project.note"], action: "project.stamp", runsAs: "clerk", params: { project: id("project") },
      handle: ({ params, data }) => data.project.update(params.project, { note: "stamped" }).then(() => undefined),
    });
    const both = Promise.withResolvers<void>();
    let holding = 0;
    export const swap = route("POST /swap/:one/:two", {
      writes: ["project"], action: "project.swap",
      body: { note: string() }, // The IDs are texts, so nobody has locked both of them in one order before.
      async handle({ params, body, data, use }) {
        use(runs).begin();
        await data.project.get(params.one, { lock: true });
        if (++holding === 2) both.resolve();
        await both.promise;
        const { note } = await data.project.get(params.two, { lock: true });
        body.note += "!";
        await use(runs).end(params.two, (note ?? "") + body.note);
        return holding;
      },
    });`,
};
const roles = { [ana]: "lead", [tom]: "reader", [kim]: "guest" };

async function company(t: TestContext) {
  const app = await started(t, undefined, {}, files);
  for (const [user, role] of Object.entries(roles)) {
    await addMember(app.database, app.workspace, { user, roles: [role], known: Object.values(roles) });
  }
  const make = async (as: string, name: string) =>
    String((await app.send("POST", "/api/v1/projects", { as, body: { name } })).json.id);
  const all = () =>
    app.database.read(app.workspace, async ({ build, rows }) => {
      const { workspace } = app;
      const projects = build.selectFrom("project").select(["name", "note"]).where("workspace_id", "=", workspace);
      const commits = build
        .selectFrom("sys_commit as c")
        .innerJoin("sys_member as m", "m.id", "c.member")
        .select(["c.action", "m.user_id as user"])
        .where("c.workspace_id", "=", workspace)
        .where("m.workspace_id", "=", workspace)
        .where("c.action", "!=", "project.create");
      return {
        projects: (await rows(projects.orderBy("name"), { name: "text", note: "text" })).map((one) => [
          one.name,
          one.note,
        ]),
        commits: (await rows(commits, { action: "text", user: "id" })).map((one) => [one.action, one.user]),
      };
    });
  return { ...app, make, all };
}
const note = { note: "done" };

test("(S) a route with writes changes a record for whoever may do its action, and the history says who it was", async (t) => {
  const { send, make, all, output } = await company(t);
  const harbor = await make(ana, "Harbor");
  const close = (as: string, id = harbor, more: object = {}) =>
    send("POST", `/projects/${id}/close`, { as, body: note, ...more });
  // Before any of its code runs: without the right, with a wrong body.
  assert.deepEqual(codeOf(await close(tom)), [403, "access.denied"]);
  assert.deepEqual(codeOf(await close(ana, harbor, { body: {} })), [422, "input.invalid"]);
  assert.doesNotMatch(output.stdout, /closing/u);
  // Two at once: the second one waits, and finds what the first one saved.
  const bodies = (await Promise.all([close(ana), close(ana)])).flatMap(({ json }) => json);
  assert.deepEqual(bodies.sort(), ["closed", "closed before"]);
  assert.deepEqual(await all(), { projects: [["Harbor", "done"]], commits: [["project.close", ana]] });
});

test("(S) the same request twice with one repeat key: one change and one answer, also at the same moment", async (t) => {
  const { send, make, all } = await company(t);
  const harbor = await make(ana, "Harbor");
  const ask = (address: string, key: string, body: object = note) =>
    send("POST", `/projects/${harbor}/${address}`, { as: ana, body, headers: { "Idempotency-Key": key } });
  // What fails leaves its key free.
  assert.deepEqual((await ask("close", "k1", {})).status, 422);
  // Without the key, the second one would hear "closed before".
  const answers = [...(await Promise.all([ask("close", '"k1"'), ask("close", "k1")])), await ask("close", "k1")];
  assert.deepEqual(
    answers.map(({ status, json, headers }) => [status, json, headers["content-type"]]),
    Array.from({ length: 3 }, () => [200, ["closed"], "application/json"]),
  );
  assert.deepEqual(await all(), { projects: [["Harbor", "done"]], commits: [["project.close", ana]] });
  assert.deepEqual(codeOf(await ask("close", "k1", { note: "other" })), [422, "request.key_reused"]);
  assert.deepEqual(codeOf(await ask("close", "two words")), [400, "request.invalid"]);
});

test("(S) a request that is broken off while it saves, and sent again with its key, is saved once and gets the first answer", async (t) => {
  const { send, make, all, port, said, tell } = await company(t);
  const harbor = await make(ana, "Harbor");
  const headers = { "Idempotency-Key": "k1" };
  const leaving = new AbortController();
  const first = fetch(`http://127.0.0.1:${port}/projects/${harbor}/hold`, {
    ...{ method: "POST", signal: leaving.signal, headers: { ...headers, Authorization: `Bearer ${ana}` } },
  });
  const left = assert.rejects(first, { name: "AbortError" });
  await said("waiting");
  leaving.abort();
  await left;
  const second = send("POST", `/projects/${harbor}/hold`, { as: ana, headers });
  tell("goOn");
  const { status, json } = await second;
  assert.deepEqual([status, json], [200, ["held"]]);
  assert.deepEqual(await all(), { projects: [["Harbor", "held"]], commits: [["project.hold", ana]] });
});

test("(S) a record that is hidden and one that nobody has give the same whole answer", async (t) => {
  const { send, make, all } = await company(t);
  const harbor = await make(ana, "Harbor");
  const answers = await Promise.all(
    [harbor, harbor.replace(/....$/u, "0000")].map(async (id) => {
      const { status, headers, json } = await send("POST", `/projects/${id}/close`, { as: kim, body: note });
      return { status, type: headers["content-type"], json: { ...json, request: "" } };
    }),
  );
  assert.equal(answers[0]?.json.code, "data.not_found");
  assert.deepEqual(answers[0], answers[1]);
  assert.deepEqual((await all()).projects, [["Harbor", null]]);
});

test("(S) whoever hears no from a route has changed nothing, whether its code threw or answered with a status from 400 on", async (t) => {
  const { send, make, all } = await company(t);
  const harbor = await make(ana, "Harbor");
  const fail = (how: string) => send("POST", `/projects/${harbor}/fail/${how}`, { as: ana });
  assert.deepEqual(codeOf(await fail("throws")), [500, "action.failed"]);
  const { status, json } = await fail("answers");
  assert.deepEqual([status, json], [409, { left: 0 }]);
  assert.deepEqual(await all(), { projects: [["Harbor", null]], commits: [] });
});
