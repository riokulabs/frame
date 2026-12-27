// Routes of a whole app on a real database: each member gets what they may see, and a GET changes nothing.
import assert from "node:assert/strict";
import { request } from "node:http";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { addMember } from "@unpublished/control-plane";
import { ana, askedAtOnce, codeOf, kim, started, stranger, tom } from "../support/app-with-rest.ts";
import { get } from "../support/started-app.ts";

const named = { name: "name", type: "string", required: true };
const collection = (name: string, fields: readonly object[]) => ({
  format: 1,
  id: `col_${name}`,
  name,
  plural: `${name}s`,
  scope: "workspace",
  fields: fields.map((field) => ({ personal: false, ...field })),
});
const files = {
  "schema/project.json": collection("project", [{ id: "fld_project_name", ...named }]),
  "schema/invoice.json": collection("invoice", [
    { id: "fld_invoice_name", ...named },
    { id: "fld_invoice_project", name: "project", type: "relation", target: "project" },
    { id: "fld_invoice_open", name: "open", type: "boolean" },
    { id: "fld_invoice_margin", name: "margin", type: "integer" },
    { id: "fld_invoice_due", name: "due", type: "date" },
    { id: "fld_invoice_total", name: "total", type: "money" },
  ]),
  // Ana does the invoices, Tom works on projects, and Kim sees only what is hers.
  "access/roles.ts": `import { allow, defineRole, except } from "@unpublished/sdk";
    const own = { where: ({ record, principal }) => record.createdBy.eq(principal.member) } as const;
    export const accountant = defineRole("accountant", { grants: [
      ...["project.create", "project.read", "invoice.create", "project.ask"].map((right) => allow(right)),
      allow("invoice.read", { fields: except("margin") }) ] });
    export const worker = defineRole("worker", { grants: [allow("project.read")] });
    export const guest = defineRole("guest", { grants: [
      allow("project.create"), allow("project.read", own) ] });`,
  "routes/questions.ts": `import { around, extend, integer, route, string } from "@unpublished/sdk";
    const ask = async (data: any, how: string) => {
      const ends: Record<string, () => unknown> = {
        unknown: () => data.project.find({ where: { colour: "red-7" } }),
        large: () => data.project.find({ sort: ["name", "id", "createdAt", "updatedAt"] }),
        mark: () => data.project.find({ after: "made up" }),
        missing: () => data.project.get("019b0000-0000-7000-8000-00000000dead"),
        hidden: () => data.invoice.find({ where: { margin: 7 } }),
      };
      await ends[how]!();
    };
    export const reads = route("GET /ask/:how", { handle: ({ params, data }) => ask(data, params.how) });
    export const writes = route("POST /ask/:how", {
      writes: ["project"], action: "project.ask", handle: ({ params, data }) => ask(data, params.how),
    });
    export const role = route("GET /ask-as-role", { runsAs: "worker", handle: ({ data }) => ask(data, "unknown") });
    export const ruled = route("GET /ruled", { handle: () => "ran" });
    export const rule = around("/ruled", async ({ data }, next) => { await ask(data, "large"); await next(); });
    export const more = extend("GET /api/v1/projects", { after: ({ data }) => ask(data, "unknown") });
    export const some = route("GET /some", {
      query: { limit: integer({ required: true }) },
      handle: ({ query, data }) => data.project!.find({ limit: query.limit }).then(({ records }) => records.length),
    });
    export const spreads = route("GET /spreads", {
      query: { key: string({ required: true }) },
      handle: ({ query, data }) => data.project!.find({ include: { [query.key]: {} } } as never).then(() => "found"),
    });
    export const forgets = route("GET /forgets", { async handle({ data }) {
      void ask(data, "unknown");
      await data.project!.find({});
      return ["went on"];
    } });`,
  "routes/projects.ts": `import { boolean, id, reply, route } from "@unpublished/sdk";
    let kept: any;
    export const summary = route("GET /projects/:project/summary", {
      params: { project: id("project") },
      async handle({ params, data }) {
        const project = await data.project!.get(params.project);
        const { records } = await data.invoice!.find({
          where: { and: [{ field: "project", op: "eq", value: project.id }, { field: "open", op: "eq", value: true }] },
          sort: ["name"],
        });
        return { name: project.name, unpaid: records.map((invoice) => invoice.name) };
      },
    });
    export const twice = route("GET /twice", {
      async handle({ data }) {
        const names = async () => (await data.project!.find({ sort: ["name"] })).records.map(({ name }) => name);
        const before = await names();
        await new Promise((goOn) => setTimeout(goOn, 2));
        return [before, await names()];
      },
    });
    export const margins = route("GET /margins", {
      handle: async ({ data }) => (await data.invoice!.find({})).records.map((invoice) => invoice.margin),
    });
    export const invoices = route("GET /invoices", {
      query: { open: boolean({ required: true }) },
      handle: async ({ query, data }) => (await data.invoice!.find({
        where: { field: "open", op: "eq", value: query.open }, sort: ["name"] })).records,
    });
    export const welcome = route("GET /welcome", {
      from: "anyone", who: "optional", handle: ({ who }) => reply(who ?? "nobody"),
    });
    export const slow = route("GET /slow", {
      async handle({ data }) {
        const before = (await data.project!.find({})).records.length;
        console.log("waiting");
        await new Promise((goOn) => process.once("goOn" as never, goOn));
        const again = async () => (await data.project!.find({})).records.length;
        void again();
        console.log("went on");
        return [before, await again()];
      },
    });
    export const whole = route("GET /whole/:invoice", {
      params: { invoice: id("invoice") },
      async handle({ params, data }) {
        const include = { project: { select: ["name"] } };
        const one = await data.invoice!.get(params.invoice, { select: ["name"], include });
        return [one, await data.invoice!.findOne({ id: params.invoice }, { include })];
      },
    });
    export const accounts = route("GET /accounts", { roles: ["accountant"], handle: () => "accounts" });
    export const tries = route("GET /tries/:project", {
      async handle({ params, data }) {
        const project = data.project as any;
        const calls = [
          () => project.create({ name: "No" }), () => project.update(params.project, { name: "No" }),
          () => project.get(params.project, { lock: true }).then(() => "read"),
        ];
        return Promise.all(calls.map(async (call) => call()).map((one) => one.catch((error) => error.name)));
      },
    });
    export const keeps = route("GET /keeps", { handle({ data }) { kept = data.project; return true; } });
    export const uses = route("GET /uses", {
      // Its own question is asked second and has its answer first, because the other one never gets any.
      handle: ({ data }) => Promise.race([kept.find({}).then(() => "kept", () => "kept"), data.project!.find({}).then(() => ["nothing"])]),
    });`,
};
const roles = { [ana]: "accountant", [tom]: "worker", [kim]: "guest" };

async function company(t: TestContext) {
  const app = await started(t, undefined, {}, files);
  for (const [user, role] of Object.entries(roles)) {
    await addMember(app.database, app.workspace, { user, roles: [role], known: Object.values(roles) });
  }
  const make = async (as: string, plural: string, body: object) => {
    const { status, json } = await app.send("POST", `/api/v1/${plural}`, { as, body });
    assert.equal(status, 201, JSON.stringify(json));
    return String(json.id);
  };
  const harbor = await make(ana, "projects", { name: "Harbor" });
  const total = { amount: "12345678901234.5", currency: "EUR" };
  const own = await make(kim, "projects", { name: "Kim's" });
  for (const [name, open] of [
    ["B", true],
    ["A", true],
    ["Paid", false],
  ] as const) {
    await make(ana, "invoices", { name, open, project: harbor, margin: 7, due: "2026-02-28", total });
  }
  return { ...app, harbor, own, make };
}

test("the summary of a project has what its caller may see", async (t) => {
  const { send, harbor, own } = await company(t);
  const summary = (project: string, as?: string) => send("GET", `/projects/${project}/summary`, { ...(as && { as }) });
  assert.deepEqual((await summary(harbor, ana)).json, { name: "Harbor", unpaid: ["A", "B"] });
  assert.deepEqual(codeOf(await summary(harbor, tom)), [403, "access.denied"]);
  // A project that is hidden, one that nobody has, and one of another form.
  assert.deepEqual(codeOf(await summary(harbor, kim)), [404, "data.not_found"]);
  assert.deepEqual(codeOf(await summary(own.replace(/....$/u, "0000"), ana)), [404, "data.not_found"]);
  assert.deepEqual(codeOf(await summary("harbor", ana)), [422, "input.invalid"]);
  assert.deepEqual(codeOf(await summary(harbor, stranger)), [404, "workspace.not_found"]);
  assert.deepEqual(codeOf(await send("GET", "/accounts", { as: tom })), [403, "access.denied"]);
  assert.equal((await send("HEAD", `/projects/${harbor}/summary`, { as: ana })).body, "");
  // Reading a field that is hidden is no empty value.
  assert.deepEqual(codeOf(await send("GET", "/margins", { as: ana })), [403, "access.field_denied"]);
});

test("a wrong question in the code of a route is no fault of the caller, and the log says what is wrong and where", async (t) => {
  const { send, output, said } = await company(t);
  const [route, action] = ["system.unexpected", "action.failed"];
  const [unknown, large] = [
    /input\.invalid \(where\.and\[0\]\.field\)\. It was in the request [0-9a-f]{32}\.\n {2}Where: routes\/questions\.ts:4:37,/u,
    /data\.query_too_large \(sort\)\. It was in the request [0-9a-f]{32}\.\n {2}Where: routes\/questions\.ts:5:35,/u,
  ];
  const cases = [
    ["GET", "/ask/unknown", route, "route GET /ask/:how", unknown],
    ["GET", "/ask/large", route, "route GET /ask/:how", large],
    ["POST", "/ask/unknown", action, "action project.ask", unknown],
    ["POST", "/ask/large", action, "action project.ask", large],
    ["GET", "/ask-as-role", route, "route GET /ask-as-role", unknown],
    ["GET", "/ruled", route, "rule around /ruled at the route GET /ruled", large],
    ["GET", "/api/v1/projects", route, "route GET /api/v1/projects", unknown],
    // The code hands on what the caller sent, so it had to check it.
    [
      "GET",
      "/some?limit=5000",
      route,
      "route GET /some",
      /data\.query_too_large \(limit\)\. It was in the request [0-9a-f]{32}\.\n {2}Where: routes\/questions\.ts:/u,
    ],
    // A key can be made of what somebody typed.
    [
      "GET",
      "/spreads?key=ana-lee",
      route,
      "route GET /spreads",
      /input\.invalid \(1 not shown\)\. It was in the request [0-9a-f]{32}\.\n {2}Where: routes\/questions\.ts:/u,
    ],
  ] as const;
  for (const [method, path, code] of cases) {
    const answer = await send(method, path, { as: ana });
    assert.deepEqual(
      [...codeOf(answer), "fields" in answer.json, typeof answer.json.request],
      [500, code, false, "string"],
      path,
    );
    assert.doesNotMatch(answer.body, /colour|sort|limit/u);
  }
  await said("not shown", "stderr");
  const [, ...told] = output.stderr.split("error system.unexpected\n");
  assert.equal(told.length, cases.length);
  for (const [at, [, , , whose, says]] of cases.entries()) {
    assert.ok(told[at]?.startsWith(`  The ${whose} had an error that nobody caught: `), told[at]);
    assert.match(String(told[at]), says);
  }
  assert.doesNotMatch(told.join(), /red-7|5000|ana-lee/u);
});

test("what the caller of a route sent or may not do keeps its code, and so does a wrong question over REST", async (t) => {
  const { send, output } = await company(t);
  const codes = async (...paths: string[]) =>
    Promise.all(paths.map(async (path) => codeOf(await send("GET", path, { as: ana }))));
  assert.deepEqual(await codes("/ask/mark", "/ask/missing", "/ask/hidden"), [
    [422, "data.page_mark_invalid"],
    [404, "data.not_found"],
    [403, "access.field_not_readable"],
  ]);
  const { json: wrong } = await send("POST", "/api/v1/invoices/.query", {
    ...{ as: ana, body: { where: { field: "colour", op: "eq", value: "red" } } },
  });
  const { json: large } = await send("GET", "/api/v1/invoices?sort=name,id,createdAt,updatedAt", { as: ana });
  assert.deepEqual([wrong.code, wrong.fields], ["input.invalid", ["where.field"]]);
  assert.deepEqual([large.code, large.fields], ["data.query_too_large", ["sort"]]);
  assert.doesNotMatch(output.stderr, /^error /mu);
});

test("a wrong question that nobody waited for is an error in the log, as it would have been with await", async (t) => {
  const { send, output, said } = await company(t);
  assert.deepEqual((await send("GET", "/forgets", { as: ana })).json, ["went on"]);
  await said("app.not_awaited", "stderr");
  assert.match(
    output.stderr,
    /^error app\.not_awaited\n.*input\.invalid \(where\.and\[0\]\.field\)\.\n {2}Where: routes\/questions/mu,
  );
});

test("a route that reads gets an invoice together with its project, with `get` as with `findOne`", async (t) => {
  const { send, harbor, make } = await company(t);
  const invoice = await make(ana, "invoices", { name: "whole", project: harbor });
  const { status, json } = await send("GET", `/whole/${invoice}`, { as: ana });
  const project = { id: harbor, version: 1, name: "Harbor" };
  assert.equal(status, 200, JSON.stringify(json));
  const [got, found] = json;
  assert.deepEqual([got, found.project], [{ id: invoice, version: 1, name: "whole", project }, project]);
});

test("a route that reads changes nothing, and what it kept of a request is of no use later", async (t) => {
  const { send, harbor, database, workspace, output } = await company(t);
  const commits = () =>
    database.read(workspace, ({ build, rows }) =>
      rows(build.selectFrom("sys_commit").select("id").where("workspace_id", "=", workspace), { id: "id" }),
    );
  const before = await commits();
  assert.deepEqual((await send("GET", `/tries/${harbor}`, { as: ana })).json, ["TypeError", "TypeError", "TypeError"]);
  assert.deepEqual(await commits(), before);
  assert.equal((await send("GET", "/keeps", { as: ana })).json, true);
  assert.deepEqual((await send("GET", "/uses", { as: kim })).json, ["nothing"]);
  assert.match(
    output.stderr,
    /The route GET \/keeps asked for records after its answer, so nothing came back\. It was in the request [0-9a-f]{32}\.\n {2}Where: routes\/projects\.ts:/u,
  );
});

test("two hundred requests of two members at once each get only what is theirs", async (t) => {
  const { send } = await company(t);
  const answers = await askedAtOnce(200, (index) => send("GET", "/twice", { as: index % 2 === 0 ? ana : kim }));
  const [ofAna, ofKim] = [["Harbor", "Kim's"], ["Kim's"]];
  const expected = Array.from({ length: 100 }, () => [
    [ofAna, ofAna],
    [ofKim, ofKim],
  ]).flat();
  assert.deepEqual(
    answers.map(({ json }) => json),
    expected,
  );
});

test("records come out of a route as they come from REST, with exact amounts and without what the caller may not see", async (t) => {
  const { send } = await company(t);
  const byRoute = await send("GET", "/invoices?open=true", { as: ana });
  const byRest = await send("GET", "/api/v1/invoices?filter[open]=true&sort=name", { as: ana });
  assert.equal(byRoute.json.length, 2, JSON.stringify(byRoute.json));
  assert.deepEqual(byRoute.json, byRest.json.records);
  assert.equal(byRoute.json[0].total.amount, "12345678901234.5000");
  assert.equal("margin" in byRoute.json[0], false);
  assert.deepEqual(codeOf(await send("GET", "/invoices", { as: ana })), [422, "input.invalid"]);
});

test("(S) an open page greets an active member of this company, and everybody else gets one and the same answer", async (t) => {
  const { link, port, database, workspace } = await company(t);
  const headers = await link();
  const page = async (as?: string) => {
    const {
      status,
      headers: sent,
      body,
    } = await get(port, "/welcome", {
      ...headers,
      ...(as && { Authorization: `Bearer ${as}` }),
    });
    const { date: _, ...others } = sent;
    return { status, headers: others, body };
  };
  const nobody = await page();
  assert.deepEqual([nobody.status, nobody.body], [200, "nobody"]);
  assert.equal(nobody.headers["cache-control"], "private, no-store");
  assert.deepEqual(await page(stranger), nobody);
  const { id, name = "" } = JSON.parse((await page(tom)).body);
  const [row] = await database.read(workspace, ({ build, rows }) =>
    rows(
      build
        .selectFrom("sys_member")
        .select(["user_id as user", "name"])
        .where("workspace_id", "=", workspace)
        .where("id", "=", id),
      {
        user: "id",
        name: "text",
      },
    ),
  );
  assert.deepEqual([row?.user, row?.name ?? ""], [tom, name]);
  await database.transaction(workspace, ({ build, run }) =>
    run(
      build
        .updateTable("sys_member")
        .set({ state: "suspended" })
        .where("workspace_id", "=", workspace)
        .where("id", "=", id),
    ),
  );
  assert.deepEqual(await page(tom), nobody);
});

test("(S) a right that ends while a route does something else is gone for its next question", async (t) => {
  const { send, said, tell, database, workspace } = await company(t);
  const answer = send("GET", "/slow", { as: tom });
  await said("waiting", "stdout");
  await database.transaction(workspace, ({ build, run }) =>
    run(build.deleteFrom("sys_member_role").where("workspace_id", "=", workspace).where("role", "=", "worker")),
  );
  await pause(50); // Its transaction ends once it has asked nothing for 20 milliseconds.
  tell("goOn");
  assert.deepEqual(codeOf(await answer), [403, "access.denied"]);
});

test("a caller who leaves is no fault of the route, whose code then gets no more records", async (t) => {
  const { said, tell, port, output } = await company(t);
  const caller = request({ host: "127.0.0.1", port, path: "/slow", headers: { Authorization: `Bearer ${ana}` } });
  caller.on("error", () => {}).end();
  await said("waiting", "stdout");
  caller.destroy();
  // These connections come after the end of that one, so the app has heard of it when they have their answers.
  await get(port, "/.ready");
  await get(port, "/.ready");
  tell("goOn");
  await said("went on", "stdout");
  // An error that nobody catches would have ended the app by now.
  assert.equal((await get(port, "/.ready")).status, 200);
  assert.equal((await get(port, "/.ready")).status, 200);
  assert.doesNotMatch(output.stderr, /GET \/slow (?:had|asked)/u);
});

async function until(isSo: () => boolean | Promise<boolean>): Promise<void> {
  const end = performance.now() + 10_000;
  while (!(await isSo())) {
    assert.ok(performance.now() < end, "it never came");
    await pause(20);
  }
}

test("(S) a server that is full of slow calls takes no other one, and all places are free once they have ended", async (t) => {
  const app = await started(t, undefined, { APP__CORE__REQUESTS_AT_ONCE: "10" }, files);
  await addMember(app.database, app.workspace, { user: ana, roles: ["accountant"], known: Object.values(roles) });
  const waiting = () => app.output.stdout.split("waiting\n").length - 1;
  for (const round of [1, 2]) {
    // One more than ten: a line with fewer than 20 still gets in, until there are a tenth more.
    const slow = Array.from({ length: 11 }, () => app.send("GET", "/slow", { as: ana }));
    await until(() => waiting() === 11 * round);
    const { status, json } = await app.send("GET", "/twice", { as: ana });
    assert.deepEqual([status, json.code], [503, "system.busy"]);
    app.tell("goOn");
    assert.deepEqual(
      (await Promise.all(slow)).map((one) => one.status),
      Array.from({ length: 11 }, () => 200),
    );
  }
  // Whoever hangs up keeps the place as long as the code runs. Once it asks for records, it never hears anything again.
  const callers = Array.from({ length: 11 }, () => {
    const caller = request({
      host: "127.0.0.1",
      port: app.port,
      path: "/slow",
      headers: { Authorization: `Bearer ${ana}` },
    });
    caller.on("error", () => {}).end();
    return caller;
  });
  await until(() => waiting() === 33);
  for (const caller of callers) {
    caller.destroy();
  }
  await pause(100);
  assert.equal((await app.send("GET", "/twice", { as: ana })).status, 503, "their code still runs");
  app.tell("goOn");
  await until(async () => (await app.send("GET", "/twice", { as: ana })).status === 200);
});
