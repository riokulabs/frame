// Routes and services that a plugin brings: whose rights count there, and who finds its services.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { stored } from "@unpublished/database";
import { ana, codeOf, kim, started, tom } from "../support/app-with-rest.ts";
import { get } from "../support/started-app.ts";

const collection = (name: string, more: readonly object[] = []) => ({
  ...{ format: 1, id: `col_${name}`, name, plural: `${name}s`, scope: "workspace" },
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
      },
    },
  },
  // Ana may do everything, Tom reads projects alone, and Kim her own invoices. The plugin reads invoices without the margin.
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    const own = { where: ({ record, principal }) => record.createdBy.eq(principal.member) } as const;
    const all = ["project.create", "project.read", "invoice.create", "invoice.read"];
    export const lead = defineRole("lead", { grants: all.map((right) => allow(right)) });
    export const worker = defineRole("worker", { grants: [allow("project.read")] });
    export const guest = defineRole("guest", { grants: [allow("invoice.create"), allow("invoice.read", own)] });`,
  ...plugin(
    "survey",
    {
      runsAs: { role: "survey.system", grants: [{ right: "invoice.read", fields: { except: ["margin"] } }] },
      hooks: [{ id: "survey.look", on: "invoice.create", at: "before" }],
      routes: [
        { name: "GET /survey" },
        { name: "GET /survey/invoices/:invoice" },
        { name: "GET /survey/hook" },
        { name: "GET /survey/numbers", runsAs: "survey.system" },
        { name: "GET /survey/open", from: "anyone", runsAs: "survey.system" },
      ],
      ...{ services: ["reports"], singletons: ["counter"] },
    },
    `import { defineHook, definePlugin, id, route, service, singleton } from "@unpublished/sdk";
    ${tried}
    const namesIn = (data, name) => tried(async () => (await data[name].find({ sort: ["name"] })).records.map((one) => one.name));
    export const reports = service("reports", ({ data }) => ({ invoices: () => namesIn(data, "invoice") }));
    export const counter = singleton("counter", { create: () => ({ count: 0 }) });
    let inHook;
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
  const app = await started(t, undefined, {}, files);
  for (const [user, role] of Object.entries(roles)) {
    await addMember(app.database, app.workspace, { user, roles: [role], known: Object.values(roles) });
  }
  const make = async (as: string, plural: string, body: object) =>
    String((await app.send("POST", `/api/v1/${plural}`, { as, body })).json.id);
  await make(ana, "projects", { name: "Harbor" });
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
  return { ...app, first, own, foreign };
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
