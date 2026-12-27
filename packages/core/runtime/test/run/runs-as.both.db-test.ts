// A route with `runsAs` reads with the rights of a role. Whoever calls it still has to be allowed to.
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { type TestContext, test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { ana, codeOf, kim, started, tom } from "../support/app-with-rest.ts";
import { production } from "../support/example-app.ts";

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

/** A guest books without an account, and somebody leaves an address for the newsletter. */
const forms = {
  "schema/course.json": collection("course"),
  "schema/invoice.json": collection("invoice"),
  "schema/booking.json": collection("booking", [
    { id: "fld_booking_course", name: "course", type: "relation", target: "course", required: true, personal: false },
  ]),
  "schema/reader.json": {
    ...{ format: 1, id: "col_reader", name: "reader", plural: "readers", scope: "workspace" },
    fields: [
      { id: "fld_reader_address", name: "address", type: "string", required: true, unique: true, personal: true },
    ],
  },
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    const all = ["course", "invoice", "booking", "reader"].flatMap((name) => ["create", "read", "update"].map((one) => allow(name + "." + one)));
    export const lead = defineRole("lead", { grants: [...all, allow("course.book"), allow("reader.join")] });
    export const form = defineRole("form", { grants: [allow("course.read"), allow("course.book"), allow("reader.join")] });
    export const letters = defineRole("letters", { grants: [allow("booking.read")] });`,
  "routes/forms.ts": `import { id, job, reply, route, string } from "@unpublished/sdk";
    export const confirm = job("booking.confirm", { runsAs: "letters", input: { booking: id("booking", { asRole: true }) }, run() {} });
    const open = { from: "anyone", runsAs: "form" } as const;
    export const book = route("POST /courses/:course/bookings", { ...open,
      limit: "30 per hour", action: "course.book", writes: ["booking"],
      params: { course: id("course") }, body: { name: string({ required: true }) },
      async handle({ params, body, data, later }) {
        const all = data as any;
        if (body.name === "reads") await all.invoice.find();
        if (body.name === "writes") await all.course.update(params.course, { name: "Mine" });
        const booking = await data.booking.create({ name: body.name, course: params.course });
        later(confirm, { booking: booking.id });
        return reply({ booked: body.name, number: booking.id }, { status: 201 });
      } });
    export const join = route("POST /readers", { ...open,
      limit: "2 per hour", action: "reader.join", writes: ["reader"], body: { address: string({ required: true }) },
      async handle({ body, data }) { await data.reader.create({ address: body.address }); } });`,
};

const inProduction = { ...production, APP__CORE__ENVIRONMENT: "production" };
async function withForms(t: TestContext, more: Readonly<Record<string, string>> = {}) {
  const app = await started(t, undefined, { APP__CORE__JOB_PLACES: "0", ...more }, forms);
  await addMember(app.database, app.workspace, { user: ana, roles: ["lead"], known: ["lead", "form", "letters"] });
  const course = String((await app.send("POST", "/api/v1/courses", { as: ana, body: { name: "Sailing" } })).json.id);
  const cookie = more === inProduction ? {} : await app.link();
  const saved = () =>
    app.database.read(app.workspace, async ({ build, rows }) => {
      const namesIn = async (table: "booking" | "course" | "reader", column: "name" | "address") => {
        const all = build.selectFrom(table).select(`${column} as name`).where("workspace_id", "=", app.workspace);
        return (await rows(all, { name: "text" })).map(({ name }) => name).sort();
      };
      const jobs = build.selectFrom("sys_job").select("id").where("workspace_id", "=", app.workspace);
      return {
        bookings: await namesIn("booking", "name"),
        courses: await namesIn("course", "name"),
        readers: await namesIn("reader", "address"),
        jobs: (await rows(jobs, { id: "id" })).length,
      };
    });
  const book = (name: string, headers: Readonly<Record<string, string>> = {}, as?: string) =>
    app.send("POST", `/courses/${course}/bookings`, {
      ...(as !== undefined && { as }),
      body: { name },
      headers: { ...cookie, ...headers },
    });
  const join = (address: string, headers: Readonly<Record<string, string>> = {}) =>
    app.send("POST", "/readers", { body: { address }, headers: { ...cookie, ...headers } });
  return { ...app, saved, book, join };
}
const nothing = { bookings: [], courses: ["Sailing"], readers: [], jobs: 0 };

test("(S) at an open route, a stranger and somebody who may do everything change and read only what the role may", async (t) => {
  const { book, saved } = await withForms(t);
  for (const as of [undefined, ana]) {
    assert.deepEqual(codeOf(await book("reads", {}, as)), [500, "action.failed"]);
    assert.equal((await book("writes", {}, as)).json.code, "action.undeclared");
  }
  assert.deepEqual(await saved(), nothing);
  assert.equal((await book("Kim")).status, 201);
  assert.deepEqual(await saved(), { ...nothing, bookings: ["Kim"], jobs: 1 });
});

test("(S) a form that is sent twice counts once, and nobody gets the answer of another with a key that they could guess", async (t) => {
  const { book, saved } = await withForms(t);
  const key = randomUUID();
  const [first, second] = [
    await book("Kim", { "Idempotency-Key": key }),
    await book("Kim", { "Idempotency-Key": key }),
  ];
  assert.deepEqual([first.status, second.status, second.json], [201, 201, first.json]);
  const other = await book("Tom", { "Idempotency-Key": key });
  assert.deepEqual(codeOf(other), [422, "request.key_reused"]);
  assert.doesNotMatch(other.body, new RegExp(`Kim|${first.json.number}`, "u"));
  const hash = createHash("sha256").update("kim@example.com").digest("hex");
  assert.deepEqual(codeOf(await book("Lee", { "Idempotency-Key": hash })), [400, "request.invalid"]);
  assert.deepEqual(await saved(), { ...nothing, bookings: ["Kim"], jobs: 1 });
});

test("(S) a page of another website saves nothing and uses up no limit, a program gets in, and one too many saves nothing", async (t) => {
  const { join, saved } = await withForms(t, inProduction);
  for (const Origin of ["https://evil.example", "null", "https://evil.example"]) {
    assert.deepEqual(codeOf(await join("a@example.com", { Origin })), [403, "auth.cross_site"]);
  }
  assert.equal((await join("a@example.com", { "Sec-Fetch-Site": "same-site" })).json.code, "auth.cross_site");
  assert.equal((await join("a@example.com")).status, 204);
  assert.equal((await join("b@example.com")).status, 204);
  assert.deepEqual(codeOf(await join("c@example.com")), [429, "limit.exceeded"]);
  assert.deepEqual((await saved()).readers, ["a@example.com", "b@example.com"]);
});

test("(S) an address that has to be unique and is there already: the answer does not say so", async (t) => {
  const { join, saved, said } = await withForms(t);
  assert.equal((await join("kim@example.com")).status, 204);
  const again = await join("kim@example.com");
  assert.equal(again.json.code, "action.refused");
  assert.doesNotMatch(again.body, /conflict|address|already|value/u);
  await said("Another record has this value already.", "stderr"); // Whoever develops the app hears it.
  assert.deepEqual((await saved()).readers, ["kim@example.com"]);
});
