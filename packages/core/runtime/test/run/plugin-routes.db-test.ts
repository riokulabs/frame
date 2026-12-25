// Routes and services that a plugin brings: whose rights count there, and who finds its services.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { ana, codeOf, kim, started, tom } from "../support/app-with-rest.ts";

const collection = (name: string, more: readonly object[] = []) => ({
  ...{ format: 1, id: `col_${name}`, name, plural: `${name}s`, scope: "workspace" },
  fields: [{ id: `fld_${name}_name`, name: "name", type: "string", required: true, personal: false }, ...more],
});
const plugin = (key: string, manifest: object, code: string) => ({
  [`node_modules/${key}/package.json`]: { type: "module", exports: "./index.js" },
  [`node_modules/${key}/plugin.manifest.json`]: { format: 1, key, module: "./index.js", ...manifest },
  [`node_modules/${key}/index.js`]: code,
});
const tried = `const tried = async (ask) => { try { return await ask(); } catch (error) { return error.code; } };`;
const files = {
  "schema/project.json": collection("project"),
  "schema/invoice.json": collection("invoice", [
    { id: "fld_invoice_margin", name: "margin", type: "integer", personal: false },
  ]),
  "app.config.json": {
    ...{ app: "helpdesk", plugins: ["@unpublished/edge-rest", "survey", "other"] },
    mayUse: { survey: ["invoice.read"] },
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
      routes: [{ name: "GET /survey" }, { name: "GET /survey/invoices/:invoice" }, { name: "GET /survey/hook" }],
      ...{ services: ["reports"], singletons: ["counter"] },
    },
    `import { defineHook, definePlugin, id, route, service, singleton } from "@unpublished/sdk";
    ${tried}
    const namesIn = (data, name) => tried(async () => (await data[name].find({ sort: ["name"] })).records.map((one) => one.name));
    export const reports = service("reports", ({ data }) => ({ invoices: () => namesIn(data, "invoice") }));
    export const counter = singleton("counter", { create: () => ({ count: 0 }) });
    let inHook;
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
    ] });`,
  ),
  ...plugin(
    "other",
    { routes: [{ name: "GET /other" }] },
    `import { definePlugin, route } from "@unpublished/sdk";
    import { counter, reports } from "survey";
    ${tried}
    export default definePlugin({ key: "other", contributes: [route("GET /other", { handle: async ({ use }) => [
      await tried(() => use(reports).invoices()), await tried(() => use(counter)), await tried(() => use({ ...reports }).invoices()),
    ] })] });`,
  ),
  "routes/app.ts": `import { route } from "@unpublished/sdk";
    // @ts-expect-error: it has no types.
    import { counter, reports } from "survey";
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
  const foreign = await make(ana, "invoices", { name: "Of another company" });
  // An app has one company so far, so this record gets another one in the database itself.
  await app.database.transaction(app.workspace, ({ build, run }) =>
    run(
      build
        .updateTable("invoice")
        .set({ workspace_id: "019b0000-0000-7000-8000-0000000000ff" })
        .where("workspace_id", "=", app.workspace)
        .where("id", "=", foreign),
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

test("(S) only the code of a plugin finds what it keeps for itself, whoever else has imported it", async (t) => {
  const { send } = await company(t);
  const refused = "service.not_offered";
  assert.deepEqual((await send("GET", "/own", { as: ana })).json, [refused, refused]);
  assert.deepEqual((await send("GET", "/other", { as: ana })).json, [refused, refused, refused]);
  assert.deepEqual((await send("GET", "/survey/hook", { as: ana })).json, ["object", true]);
});
