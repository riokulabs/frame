// A member of a test calls an address of the app (RFC 33 rules 53 to 62).
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { type TestApp, testApp } from "@unpublished/testing";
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
