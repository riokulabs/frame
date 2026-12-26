// A member of a test calls an address of the app (RFC 33 rules 53 to 62).
import assert from "node:assert/strict";
import { before, test } from "node:test";
import type { ServiceDefinition } from "@unpublished/contracts";
import { fake, type TestApp, testApp } from "@unpublished/testing";
import { folderWith } from "../support/folder.ts";

const files = {
  "package.json": { type: "module" },
  // The app serves many companies. A test needs no second database for that.
  "app.config.json": {
    ...{ app: "projects", plugins: [] },
    settings: { core: { workspaces: "many", controlDatabaseName: "projects_control" } },
  },
  "schema/project.json": {
    ...{ format: 1, id: "col_project", name: "project", plural: "projects", scope: "workspace" },
    fields: [{ id: "fld_name", name: "name", type: "string", max: 40, required: true, personal: false }],
  },
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    const rights = ["project.read", "project.create", "project.update", "project.rename"];
    export const lead = defineRole("lead", { grants: rights.map((right) => allow(right)) });
    export const guest = defineRole("guest", { grants: [] });`,
  "services/price.ts": `import { service } from "@unpublished/sdk";
    export const price = service("price", () => ({ of: async (name: string) => name.length }));
    Object.assign(globalThis, { price });`,
  "routes/projects.ts": `import { id, redirect, route, signed, stripe, text, unchecked } from "@unpublished/sdk";
    import { price } from "../services/price.ts";
    const params = { project: id("project") };
    export const summary = route("GET /projects/:project/summary", { params, async handle({ params, data, use }) {
      const { name } = await (data as any).project.get(params.project);
      return { name, price: await use(price).of(name) };
    } });
    export const rename = route("PATCH /projects/:project", {
      ...{ params, body: { name: text({ required: true }) }, writes: ["project"], action: "project.rename" },
      async handle({ params, body, data, now }) {
        await (data as any).project.update(params.project, { name: body.name });
        return { now };
      },
    });
    export const found = route("GET /found/:project", {
      params, handle: ({ params, linkTo }) => redirect("/projects/" + params.project + "/summary?from=" + linkTo("/hello")),
    });
    export const rare = route("GET /rare", { roles: ["lead"], limit: "1 per minute", handle: () => "once" });
    export const hello = route("GET /hello", { from: "anyone", query: { to: text() },
      handle: ({ query }) => "hello " + (query.to ?? "all") });
    export const once = route("GET /once", { from: "anyone", limit: "1 per minute", handle: () => "once" });
    export const endless = route("GET /endless", { handle: () => new Response(new ReadableStream({
      pull: (pieces) => pieces.enqueue(new Uint8Array(100)),
    })) });
    export const paid = route("POST /webhooks/stripe", {
      from: signed(stripe, { secret: "env:STRIPE_SECRET_THAT_NOBODY_HAS" }),
      body: unchecked<{ invoice: string }>(), handle: ({ body }) => "paid " + body.invoice,
    });
    export const unread = route("GET /unread", { from: "anyone", handle: ({ data }) => (data as any).project.find({}) });
    export const broken = route("GET /broken", { handle() { throw new Error("The password is hunter2"); } });`,
};

let folder: string;
let app: TestApp;
before(async () => {
  folder = await folderWith(files);
  app = await testApp(folder);
});
const company = async () => {
  const workspace = await app.workspace();
  const lead = await workspace.member({ roles: ["lead"] });
  const { id } = await lead.run("project.create", { name: "Harbor" });
  return { workspace, lead, project: String(id) };
};
const codeOf = async (answer: Response) => [answer.status, ((await answer.json()) as { code: string }).code];

test("(S) two companies ask the same address at the same moment, and each gets only its own", async () => {
  const [acme, birch] = [await company(), await company()];
  const ask = ({ lead }: typeof acme, project: string) => lead.get(`/projects/${project}/summary`);
  const own = await Promise.all([ask(acme, acme.project), ask(birch, birch.project)]);
  assert.deepEqual(await Promise.all(own.map((answer) => answer.json())), [
    { name: "Harbor", price: 6 },
    { name: "Harbor", price: 6 },
  ]);
  // The ID of the other company answers like one that nobody has.
  const nobody = acme.project.replace(/.{4}$/u, "ffff");
  for (const project of [birch.project, nobody]) {
    assert.deepEqual(await codeOf(await ask(acme, project)), [404, "data.not_found"]);
  }
  const change = await acme.lead.patch(`/projects/${birch.project}`, { body: { name: "Mine" } });
  assert.deepEqual(await codeOf(change), [404, "data.not_found"]);
  assert.equal((await birch.lead.get("project", birch.project)).name, "Harbor");
  const guest = await acme.workspace.member({ roles: ["guest"] });
  // They hear nothing of a project that they may not read, not even that it is there.
  assert.deepEqual(await codeOf(await ask({ ...acme, lead: guest }, acme.project)), [404, "data.not_found"]);
  assert.deepEqual(await codeOf(await guest.get("/rare")), [403, "access.denied"]);
  assert.equal((await acme.workspace.stranger.get(`/projects/${acme.project}/summary`)).status, 401);
});

test("an answer is the one of a running app, also a refusal", async () => {
  const { workspace, lead, project } = await company();
  const { stranger } = workspace;
  assert.equal(await (await stranger.get("/hello?to=Tom")).text(), "hello Tom");
  assert.equal((await lead.patch(`/projects/${project}`, { body: { name: "Pier" } })).status, 200);
  assert.equal((await lead.get("project", project)).name, "Pier");
  assert.equal(
    (await lead.get(`/found/${project}`)).headers.get("location"),
    `/projects/${project}/summary?from=http://localhost:3000/hello`,
  );
  const bytes = new TextEncoder().encode('{ "name": "Quay" }').buffer;
  const asJson = { "content-type": "application/json" };
  assert.equal((await lead.patch(`/projects/${project}`, { headers: asJson, body: bytes })).status, 200);
  assert.equal((await lead.get("project", project)).name, "Quay");
  const refused = [
    [await lead.patch(`/projects/${project}`, { headers: asJson, body: '{ "name": ' }), 400],
    [await lead.patch(`/projects/${project}`, { body: {} }), 422],
    [await lead.get("/nowhere"), 404],
    [await stranger.post("/hello"), 405],
    [await stranger.get("/once"), 200],
    [await stranger.get("/once"), 429],
    [await stranger.get("/once", { from: "192.0.2.9" }), 200],
  ] as const;
  assert.deepEqual(
    refused.map(([{ status }]) => status),
    refused.map(([, status]) => status),
  );
});

test("a limit and the time of a route go by the clock of the test, and each company counts by itself", async () => {
  const [acme, birch] = [await company(), await company()];
  const statuses = async () => [(await acme.lead.get("/rare")).status, (await birch.lead.get("/rare")).status];
  assert.deepEqual(await statuses(), [200, 200]);
  assert.deepEqual(await statuses(), [429, 429]);
  const before = app.clock.now;
  try {
    app.clock.set("2026-01-01T00:00:00Z"); // Set back, it frees no place.
    assert.deepEqual(await statuses(), [429, 429]);
    app.clock.set("2027-01-06T09:00:00Z");
    assert.deepEqual(await statuses(), [200, 200]);
    const renamed = await acme.lead.patch(`/projects/${acme.project}`, { body: { name: "Pier" } });
    assert.deepEqual(await renamed.json(), { now: "2027-01-06T09:00:00.000Z" });
  } finally {
    app.clock.set(before);
  }
});

test("a stand-in holds for a route too", async () => {
  const { price } = globalThis as unknown as { price: ServiceDefinition<{ of(name: string): Promise<number> }> };
  const other = await testApp(folder, { fakes: [fake(price, { of: async () => 99 })] });
  const lead = await (await other.workspace()).member({ roles: ["lead"] });
  const { id } = await lead.run("project.create", { name: "Harbor" });
  assert.deepEqual(await (await lead.get(`/projects/${id}/summary`)).json(), { name: "Harbor", price: 99 });
});

test("whoever writes a test hears what is wrong with the call, and where a route failed", async (t) => {
  const { workspace, lead } = await company();
  const written = t.mock.method(process.stderr, "write", () => true);
  const answer = await lead.get("/broken");
  const lines = written.mock.calls.map(({ arguments: [line] }) => String(line)).join("");
  await lead.get("/unread");
  const known = String(written.mock.calls.at(-1)?.arguments[0]);
  written.mock.restore();
  assert.match(known, /GET \/unread.* failed: .*nobody's rights count there\. To repair it: add runsAs /u);
  assert.deepEqual(await codeOf(answer), [500, "system.unexpected"]);
  assert.match(lines, /GET \/broken.*failed.*routes\/projects\.ts:\d+:\d+/u);
  assert.doesNotMatch(lines, /hunter2/u);

  await assert.rejects(lead.post("hello" as "/hello"), { name: "TypeError", message: /begins with "\/"/u });
  const headers = { Cookie: "a=b" };
  await assert.rejects(lead.get("/hello", { headers }), { name: "TypeError", message: /signed in already/u });
  assert.equal((await workspace.stranger.get("/hello", { headers })).status, 200);
});

test("the end of the app cuts an answer that has no end and that nobody has read", async () => {
  const own = await testApp(folder);
  const lead = await (await own.workspace()).member({ roles: ["lead"] });
  const answer = await lead.get("/endless");
  assert.equal(answer.status, 200);
  await own.close();
  await assert.rejects(answer.arrayBuffer());
});

test("(S) a message is taken only with a signature, at the time of the test and without the real secret", async () => {
  const { workspace, lead } = await company();
  const { stranger } = workspace;
  const send = (options: object) => stranger.post("/webhooks/stripe", { body: { invoice: "7" }, ...options });
  assert.equal(await (await send({ signed: true })).text(), "paid 7");
  const time = Math.floor(Date.parse(app.clock.now) / 1000);
  const wrong = { "stripe-signature": `t=${time},v1=${"0".repeat(64)}` };
  for (const options of [{}, { headers: wrong }]) {
    assert.deepEqual(await codeOf(await send(options)), [401, "auth.required"]);
  }
  const before = app.clock.now;
  try {
    app.clock.set("2027-03-01T09:00:00Z");
    assert.equal((await send({ signed: true })).status, 200);
  } finally {
    app.clock.set(before);
  }
  await assert.rejects(stranger.post("/hello", { signed: true }), { name: "TypeError", message: /No signed route/u });
  const asStranger = lead as typeof stranger;
  await assert.rejects(asStranger.post("/webhooks/stripe", { signed: true }), { name: "TypeError" });
});
