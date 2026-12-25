// A route with `runsAs` reads with the rights of a role. Whoever calls it still has to be allowed to.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { ana, codeOf, kim, started, stranger, tom } from "../support/app-with-rest.ts";

const collection = (name: string, more: readonly object[] = []) => ({
  ...{ format: 1, id: `col_${name}`, name, plural: `${name}s`, scope: "workspace" },
  fields: [{ id: `fld_${name}_name`, name: "name", type: "string", required: true, personal: false }, ...more],
});
const files = {
  "schema/project.json": collection("project"),
  "schema/invoice.json": collection("invoice", [
    { id: "fld_invoice_project", name: "project", type: "relation", target: "project", personal: false },
    { id: "fld_invoice_margin", name: "margin", type: "integer", personal: false },
    { id: "fld_invoice_hours", name: "hours", type: "integer", personal: false },
  ]),
  // Ana may do everything, Tom sees projects alone, and Kim only her own ones. The role of the routes sees invoices alone.
  "access/roles.ts": `import { allow, defineRestriction, defineRole, except } from "@unpublished/sdk";
    const own = { where: ({ record, principal }) => record.createdBy.eq(principal.member) } as const;
    const all = ["project.create", "project.read", "invoice.create", "invoice.read"];
    export const lead = defineRole("lead", { grants: all.map((right) => allow(right)) });
    export const worker = defineRole("worker", { grants: [allow("project.read")] });
    export const guest = defineRole("guest", { grants: [allow("project.create"), allow("project.read", own)] });
    export const reporter = defineRole("reporter", { grants: [allow("invoice.read", { fields: except("margin") })] });
    export const secret = defineRestriction("invoice.read", {
      must: ({ record }) => record.name.ne("Secret"), message: "Nobody reads this one." });`,
  "routes/reports.ts": `import { around, id, reply, route, service } from "@unpublished/sdk";
    const namesIn = async (data: any, name: string) => data[name].find({ sort: ["name"] }).then(
      ({ records }: any) => records.map((one: any) => one.name), (error: any) => error.code);
    export const invoices = service("invoices", ({ data }) => ({ names: () => namesIn(data, "invoice") }));
    let seen: unknown;
    export const rule = around("/reports/*", async ({ data }, next) => { seen = await namesIn(data, "invoice"); await next(); });
    export const report = route("GET /reports/:project", {
      runsAs: "reporter", roles: ["worker", "guest"], params: { project: id("project") },
      handle: async ({ data, use }) => ({
        invoices: await namesIn(data, "invoice"), projects: await namesIn(data, "project"),
        byService: await use(invoices).names(), byRule: seen, hours: await data.invoice!.sum("hours"),
      }),
    });
    export const one = route("GET /invoices/:invoice", {
      runsAs: "reporter", params: { invoice: id("invoice", { asRole: true }) },
      handle: async ({ params, data }) => [(await data.invoice!.get(params.invoice)).name],
    });
    export const hidden = route("GET /hidden/:invoice", {
      runsAs: "reporter", params: { invoice: id("invoice") }, handle: () => "read",
    });
    export const search = route("POST /search", {
      runsAs: "reporter", roles: ["worker"], query: { near: id("invoice") }, body: { like: id("invoice") }, handle: () => ["read"],
    });
    export const fails = route("GET /fails", {
      runsAs: "reporter", handle: ({ data }) => data.invoice!.find({ sort: ["margin"] }),
    });
    export const own = route("GET /own", { handle: ({ data }) => namesIn(data, "invoice").then((names) => [names]) });
    export const page = route("GET /page", {
      from: "anyone", who: "optional", runsAs: "reporter",
      handle: async ({ data, who }) => reply([who !== undefined, await namesIn(data, "invoice"), await namesIn(data, "project")]),
    });`,
};
const roles = { [ana]: "lead", [tom]: "worker", [kim]: "guest" };

async function company(t: TestContext) {
  const app = await started(t, undefined, {}, files);
  for (const [user, role] of Object.entries(roles)) {
    await addMember(app.database, app.workspace, { user, roles: [role], known: Object.values(roles) });
  }
  const make = async (as: string, plural: string, body: object) =>
    String((await app.send("POST", `/api/v1/${plural}`, { as, body })).json.id);
  const harbor = await make(ana, "projects", { name: "Harbor" });
  const own = await make(kim, "projects", { name: "Kim's" });
  const invoice = await make(ana, "invoices", { name: "First", project: harbor, hours: 5 });
  const secret = await make(ana, "invoices", { name: "Second", project: harbor, hours: 7 });
  // Nobody can give it this name in the app, because then nobody may read it.
  await app.database.transaction(app.workspace, ({ build, run }) =>
    run(
      build
        .updateTable("invoice")
        .set({ name: "Secret" })
        .where("workspace_id", "=", app.workspace)
        .where("id", "=", secret),
    ),
  );
  return { ...app, harbor, own, invoice, secret };
}

test("(S) a route reads what its role may and nothing that only the caller may, and the rule around it reads as the caller", async (t) => {
  const { send, harbor, own } = await company(t);
  const names = { invoices: ["First"], projects: "access.denied", byService: ["First"], byRule: "access.denied" };
  const expected = { ...names, hours: "5" }; // Without the 7 of the one that nobody reads.
  for (const [as, project] of [
    [tom, harbor],
    [kim, own],
  ] as const) {
    assert.deepEqual((await send("GET", `/reports/${project}`, { as })).json, expected);
    assert.deepEqual((await send("GET", "/own", { as })).json, ["access.denied"]);
  }
  // The role may read all that the route shows. Ana has none of the roles that may call it.
  assert.deepEqual(codeOf(await send("GET", `/reports/${harbor}`, { as: ana })), [403, "access.denied"]);
});

test("(S) a record in the address or the body has to be there for the caller, and with asRole for the role", async (t) => {
  const { send, harbor, invoice, secret } = await company(t);
  const gone = [404, "data.not_found"];
  assert.deepEqual(codeOf(await send("GET", `/reports/${harbor}`, { as: kim })), gone);
  assert.deepEqual(codeOf(await send("GET", `/hidden/${invoice}`, { as: tom })), gone);
  const search = (query: string, body: object) => send("POST", `/search${query}`, { as: tom, body });
  assert.deepEqual((await search("", {})).json, ["read"]);
  assert.deepEqual(codeOf(await search(`?near=${invoice}`, {})), gone);
  assert.deepEqual(codeOf(await search("", { like: invoice })), gone);
  assert.deepEqual((await send("GET", `/invoices/${invoice}`, { as: tom })).json, ["First"]);
  // What the role met says nothing to the caller, not even the name of a field.
  const failed = await send("GET", "/fails", { as: tom });
  assert.deepEqual(codeOf(failed), [403, "access.field_not_readable"]);
  assert.doesNotMatch(JSON.stringify(failed.json), /margin/u);
  // A restriction holds for the role too.
  assert.deepEqual(codeOf(await send("GET", `/invoices/${secret}`, { as: tom })), gone);
});

test("(S) an open route reads with its role alone, whoever is signed in", async (t) => {
  const { send, link } = await company(t);
  const headers = await link();
  for (const [as, isMember] of [
    [undefined, false],
    [stranger, false],
    [ana, true],
  ] as const) {
    const { json } = await send("GET", "/page", { headers, ...(as && { as }) });
    assert.deepEqual(json, [isMember, ["First"], "access.denied"]);
  }
});
