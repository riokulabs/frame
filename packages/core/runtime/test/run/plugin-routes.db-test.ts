// Routes and services that a plugin brings: whose rights count there, and who finds its services.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { type TestContext, test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { stored } from "@unpublished/database";
import { ana, codeOf, kim, started, tom } from "../support/app-with-rest.ts";
import { get } from "../support/started-app.ts";

const collection = (name: string, more: readonly object[] = [], of = "") => ({
  ...{ format: 1, id: `col_${name}`, name: `${of}${name}`, plural: `${name}s`, scope: "workspace" },
  fields: [{ id: `fld_${name}_name`, name: "name", type: "string", required: true, personal: false }, ...more],
});
/** The first has another name than its key. */
const packages = { survey: "@example/survey", other: "other" };
const plugin = (key: keyof typeof packages, manifest: object, code: string) => ({
  [`node_modules/${packages[key]}/package.json`]: { type: "module", exports: "./index.js" },
  [`node_modules/${packages[key]}/plugin.manifest.json`]: { format: 1, key, module: "./index.js", ...manifest },
  [`node_modules/${packages[key]}/index.js`]: code,
});
const tried = `const tried = async (ask) => { try { return await ask(); } catch (error) { return error.code; } };`;
const ofSender = "secret-that-the-sender-has";
/** Routes of the plugin that change something: the address, the verb of the action, and what it writes. */
const changes: readonly (readonly [name: string, action: string, writes: readonly string[], more?: object])[] = [
  ["POST /survey/projects", "name", ["project"]],
  ["POST /survey/invoices", "bill", ["invoice"]],
  ["POST /survey/payments", "pay", ["invoice"], { runsAs: "survey.system" }],
  ["POST /survey/questions", "ask", []],
  ["POST /survey/loaded/:from/:record", "look", ["invoice"]],
  ["POST /survey/messages", "receive", ["invoice"], { from: "signed", runsAs: "survey.system" }],
];
const files = {
  "schema/project.json": collection("project"),
  "schema/invoice.json": collection("invoice", [
    { id: "fld_invoice_margin", name: "margin", type: "integer", personal: false },
  ]),
  "app.config.json": {
    ...{ app: "helpdesk", plugins: ["@unpublished/edge-rest", "@example/survey", "other"] },
    mayUse: { "@example/survey": ["invoice.read"] },
    mayOpen: {
      "@example/survey": {
        "GET /survey/numbers": { runsAs: true },
        "GET /survey/open": { from: "anyone", runsAs: true },
        "POST /survey/messages": { from: "signed", runsAs: true },
      },
    },
    mayWrite: { "@example/survey": ["project", "invoice"] },
    settings: { survey: { webhookSecret: "env:SURVEY_SECRET" } },
  },
  // Ana may do everything, Tom reads projects alone, and Kim her own invoices. The plugin reads invoices without the margin.
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    const own = { where: ({ record, principal }) => record.createdBy.eq(principal.member) } as const;
    const answers = ["survey.note.name", "survey.note.bill", "survey.note.pay", "survey.note.ask", "survey.note.look"];
    const all = ["project.create", "project.read", "invoice.create", "invoice.read", ...answers];
    export const lead = defineRole("lead", { grants: all.map((right) => allow(right)) });
    export const worker = defineRole("worker", { grants: [allow("project.read")] });
    export const guest = defineRole("guest", { grants: [
      allow("invoice.create"), allow("invoice.read", own), allow("survey.note.bill"), allow("survey.note.pay"),
      allow("survey.note.look") ] });`,
  "node_modules/@example/survey/schema/note.json": collection("note", [], "survey."),
  ...plugin(
    "survey",
    {
      runsAs: {
        role: "survey.system",
        grants: [{ right: "invoice.read", fields: { except: ["margin"] } }, "survey.note.receive"],
      },
      settings: { type: "object", properties: { webhookSecret: { type: "string", secret: true } } },
      hooks: [{ id: "survey.look", on: "invoice.create", at: "before" }],
      schema: ["survey.note"],
      routes: [
        ...changes.map(([name, action, writes, more]) => ({ name, action: `survey.note.${action}`, writes, ...more })),
        { name: "GET /survey" },
        { name: "GET /survey/invoices/:invoice" },
        { name: "GET /survey/hook" },
        { name: "GET /survey/numbers", runsAs: "survey.system" },
        { name: "GET /survey/open", from: "anyone", runsAs: "survey.system" },
      ],
      ...{ services: ["reports"], singletons: ["counter"] },
    },
    `import { defineHook, definePlugin, id, load, route, service, signature, signed, singleton, string, unchecked } from "@unpublished/sdk";
    ${tried}
    const namesIn = (data, name) => tried(async () => (await data[name].find({ sort: ["name"] })).records.map((one) => one.name));
    export const reports = service("reports", ({ data }) => ({ invoices: () => namesIn(data, "invoice") }));
    export const counter = singleton("counter", { create: () => ({ count: 0 }) });
    const found = load("found", { params: ["from", "record"], get: async ({ params, data }) =>
      [(await data[params.from].get(params.record)).name, typeof data.invoice.create] });
    let inHook;
    const renamed = async (data, invoice, name) => {
      await data.invoice.get(invoice, { lock: true });
      return data.invoice.update(invoice, { name });
    };
    const all = async ({ data }) => ({
      invoices: await Promise.all((await data.invoice.find({ sort: ["name"] })).records.map(
        async (one) => [one.name, await tried(() => one.margin)])),
      projects: await namesIn(data, "project"),
    });
    export default definePlugin({ key: "survey", contributes: [
      reports, counter,
      defineHook("survey.look", { on: "invoice.create", at: "before", async run({ use }) {
        use(counter).count += 1;
        inHook = [typeof (await use(reports).invoices()), use(counter).count > 0];
      } }),
      route("GET /survey", { handle: async ({ data, use }) => ({
        invoices: await namesIn(data, "invoice"), projects: await namesIn(data, "project"), byService: await use(reports).invoices(),
      }) }),
      route("GET /survey/invoices/:invoice", {
        params: { invoice: id("invoice") }, handle: async ({ params, data }) => data.invoice.get(params.invoice),
      }),
      route("GET /survey/hook", { handle: () => inHook }),
      route("GET /survey/numbers", { runsAs: "survey.system", handle: all }),
      route("GET /survey/open", { from: "anyone", runsAs: "survey.system", handle: all }),
      route("POST /survey/projects", { action: "survey.note.name", writes: ["project"], body: { id: id("project") },
        handle: ({ body, data }) => data.project.update(body.id, { name: "Changed" }) }),
      route("POST /survey/invoices", { action: "survey.note.bill", writes: ["invoice"], body: { id: string() },
        handle: ({ body, data }) => renamed(data, body.id, "Changed") }),
      route("POST /survey/payments", { action: "survey.note.pay", writes: ["invoice"], runsAs: "survey.system", body: { id: string() },
        handle: ({ body, data }) => renamed(data, body.id, "Paid") }),
      route("POST /survey/questions", { action: "survey.note.ask", writes: [], handle: () => ["asked"] }),
      route("POST /survey/loaded/:from/:record", { action: "survey.note.look", writes: ["invoice"], load: [found],
        handle: ({ found, data }) => [...found, typeof data.invoice.create] }),
      route("POST /survey/messages", {
        from: signed(signature({ header: "X-Survey", encoding: "hex" }), { secret: "setting:webhookSecret" }),
        body: unchecked(), once: ({ body }) => body.id, runsAs: "survey.system", action: "survey.note.receive", writes: ["invoice"],
        handle: async ({ body, data }) => { await data.invoice.create({ name: "By message " + body.id }); return []; },
      }),
    ] });`,
  ),
  ...plugin(
    "other",
    { routes: [{ name: "GET /other" }] },
    `import { definePlugin, route } from "@unpublished/sdk";
    import { counter, reports } from "@example/survey";
    ${tried}
    export default definePlugin({ key: "other", contributes: [route("GET /other", { handle: async ({ use }) => [
      await tried(() => use(reports).invoices()), await tried(() => use(counter)), await tried(() => use({ ...reports }).invoices()),
    ] })] });`,
  ),
  "routes/app.ts": `import { route } from "@unpublished/sdk";
    // @ts-expect-error: it has no types.
    import { counter, reports } from "@example/survey";
    ${tried.replace("(ask)", "(ask: () => unknown)").replace("(error)", "(error: any)")}
    export const own = route("GET /own", { handle: async ({ use }) => [
      await tried(() => use(reports as any)), await tried(() => use(counter as any)),
    ] });`,
};
const roles = { [ana]: "lead", [tom]: "worker", [kim]: "guest" };

async function company(t: TestContext) {
  const app = await started(t, undefined, { SURVEY_SECRET: ofSender }, files);
  for (const [user, role] of Object.entries(roles)) {
    await addMember(app.database, app.workspace, { user, roles: [role], known: Object.values(roles) });
  }
  const make = async (as: string, plural: string, body: object) =>
    String((await app.send("POST", `/api/v1/${plural}`, { as, body })).json.id);
  const project = await make(ana, "projects", { name: "Harbor" });
  const first = await make(ana, "invoices", { name: "First", margin: 7 });
  const own = await make(kim, "invoices", { name: "Kim's" });
  // An app has one company so far, so the record of another one is written in the database itself.
  const [foreign, now] = ["019b0000-0000-7000-8000-0000000000f1", stored("datetime", "2026-01-01T00:00:00Z")];
  await app.database.transaction("019b0000-0000-7000-8000-0000000000ff", ({ build, run, workspaceId }) =>
    run(
      build.insertInto("invoice").values({
        ...{ workspace_id: workspaceId, id: foreign, name: "Of another company" },
        ...{ version: 1, edit_version: 1, created_at: now, updated_at: now },
      }),
    ),
  );
  /** All names, and how often the history has a change. */
  const saved = () =>
    app.database.read(app.workspace, async ({ build, rows }) => {
      const namesIn = (table: string) =>
        rows(build.selectFrom(table).select("name").where("workspace_id", "=", app.workspace).orderBy("name"), {
          name: "text",
        });
      const commits = build.selectFrom("sys_commit").select("id").where("workspace_id", "=", app.workspace);
      return {
        names: [...(await namesIn("project")), ...(await namesIn("invoice"))].map(({ name }) => name),
        commits: (await rows(commits, { id: "id" })).length,
      };
    });
  return { ...app, first, own, foreign, project, saved };
}

test("(S) a route of a plugin, and its service, read what both the caller and the plugin may read", async (t) => {
  const { send, first, own, foreign } = await company(t);
  const denied = "access.denied";
  const cases: readonly [as: string, invoices: unknown][] = [
    [ana, ["First", "Kim's"]], // She may read projects, and the plugin may not.
    [tom, denied], // The plugin may read invoices, and he may not.
    [kim, ["Kim's"]],
  ];
  const answers = await Promise.all(cases.map(([as]) => send("GET", "/survey", { as })));
  assert.deepEqual(
    answers.map(({ json }) => json),
    cases.map(([, invoices]) => ({ invoices, projects: denied, byService: invoices })),
  );
  const one = await send("GET", `/survey/invoices/${first}`, { as: ana });
  assert.deepEqual([one.json.name, "margin" in one.json], ["First", false]);
  assert.equal((await send("GET", `/survey/invoices/${own}`, { as: kim })).json.name, "Kim's");
  // Hidden from her, of another company, and never there: the same answer.
  for (const [as, id] of [
    [kim, first],
    [ana, foreign],
    [ana, "019b0000-0000-7000-8000-0000000000ee"],
  ] as const) {
    assert.deepEqual(codeOf(await send("GET", `/survey/invoices/${id}`, { as })), [404, "data.not_found"]);
  }
});

test("(S) a route that the app has opened reads as the role of the plugin alone, for a member and for a stranger", async (t) => {
  const { send, link, port } = await company(t);
  const ofPlugin = {
    invoices: [
      ["First", "access.field_denied"],
      ["Kim's", "access.field_denied"],
    ],
    projects: "access.denied",
  };
  // Tom may read projects and no invoices, and the plugin the other way round.
  assert.deepEqual((await send("GET", "/survey/numbers", { as: tom })).json, ofPlugin);
  const stranger = await link();
  assert.deepEqual(JSON.parse((await get(port, "/survey/open", stranger)).body), ofPlugin);
  assert.equal((await get(port, "/survey/numbers", stranger)).status, 401);
});

test("(S) only the code of a plugin finds what it keeps for itself, whoever else has imported it", async (t) => {
  const { send } = await company(t);
  const refused = "service.not_offered";
  assert.deepEqual((await send("GET", "/own", { as: ana })).json, [refused, refused]);
  assert.deepEqual((await send("GET", "/other", { as: ana })).json, [refused, refused, refused]);
  assert.deepEqual((await send("GET", "/survey/hook", { as: ana })).json, ["object", true]);
});

test("(S) a route of a plugin that changes something is held to the rights of the plugin inside the transaction too", async (t) => {
  const { send, project, saved } = await company(t);
  const before = await saved();
  // Ana may read this project and call the route, and the app lets the plugin write projects. But the plugin may not read
  // them, so for its route there is no such project.
  const refused = await send("POST", "/survey/projects", { as: ana, body: { id: project } });
  assert.deepEqual(codeOf(refused), [404, "data.not_found"]);
  assert.deepEqual(await saved(), before);
});

test("(S) nor does it do more than its caller may, unless it runs as the plugin, and its action always needs a right", async (t) => {
  const { send, first, own, project, saved } = await company(t);
  const change = (as: string, path: string, id: string) => send("POST", `/survey/${path}`, { as, body: { id } });
  const before = await saved();
  // The plugin may read all invoices, and Kim her own alone. Tom has no right to the actions.
  assert.deepEqual(codeOf(await change(kim, "invoices", first)), [404, "data.not_found"]);
  assert.deepEqual(codeOf(await change(tom, "invoices", first)), [403, "access.denied"]);
  assert.deepEqual(codeOf(await change(tom, "payments", first)), [403, "access.denied"]);
  assert.deepEqual(await saved(), before);
  assert.equal((await change(kim, "invoices", own)).status, 200);
  assert.equal((await change(kim, "payments", first)).status, 200);
  assert.deepEqual(await saved(), { names: ["Harbor", "Changed", "Paid"], commits: before.commits + 2 });
  // The same for what such a route loads, which only reads. The plugin may not read projects, and Kim only her own invoice.
  const loaded = (as: string, record: string) => send("POST", `/survey/loaded/${record}`, { as });
  assert.deepEqual((await loaded(kim, `invoice/${own}`)).json, ["Changed", "undefined", "function"]);
  assert.deepEqual(codeOf(await loaded(kim, `invoice/${first}`)), [404, "data.not_found"]);
  assert.deepEqual(codeOf(await loaded(ana, `project/${project}`)), [404, "data.not_found"]);
  // Also one that writes nothing asks for the right.
  assert.deepEqual((await send("POST", "/survey/questions", { as: ana })).json, ["asked"]);
  assert.deepEqual(codeOf(await send("POST", "/survey/questions", { as: tom })), [403, "access.denied"]);
});

test("(S) a signed message for a plugin counts once, by the secret in its own setting, and a wrong one runs nothing", async (t) => {
  const { link, port, saved } = await company(t);
  const cookie = await link();
  const body = JSON.stringify({ id: "m1" });
  const post = (secret: string) => {
    const signature = createHmac("sha256", secret).update(body).digest("hex");
    return get(
      port,
      "/survey/messages",
      { ...cookie, "Content-Type": "application/json", "X-Survey": signature },
      "POST",
      body,
    );
  };
  const before = await saved();
  assert.equal((await post("another")).status, 401);
  assert.deepEqual(await saved(), before);
  assert.deepEqual([(await post(ofSender)).status, (await post(ofSender)).status], [200, 200]);
  const { names, commits } = await saved();
  assert.deepEqual(
    [names.filter((name) => name?.startsWith("By message")), commits],
    [["By message m1"], before.commits + 1],
  );
});
