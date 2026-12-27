// Code reads the members of a company as a program over REST does: the same ones, with the same fields and the same rights.
import assert from "node:assert/strict";
import { randomUUIDv7 } from "node:crypto";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { addMember, addOrGiveRoles } from "@unpublished/control-plane";
import { ana, joined, kim, started, stranger, tom } from "../support/app-with-rest.ts";

const members = "/api/v1/core/members";
const files = {
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    const reads = allow("core.member.read");
    const looks = ["ticket.look", "ticket.begin", "ticket.swap", "ticket.create", "ticket.read"].map((right) => allow(right));
    export const lead = defineRole("lead", { grants: [reads, ...looks] });
    export const guest = defineRole("guest", { grants: [
      allow("core.member.read", { where: ({ record, principal }) => record.id.eq(principal.member), history: true }), ...looks] });
    export const nameless = defineRole("nameless", { grants: [allow("core.member.read", { fields: [] }), ...looks] });
    export const agent = defineRole("agent", { grants: looks });
    export const robot = defineRole("robot", { grants: [reads] });
    export const mute = defineRole("mute", { grants: [allow("ticket.read")] });`,
  "actions/ticket.ts": `import { icontains, service } from "@unpublished/sdk";
    const tried = (work: () => Promise<unknown>) => work().catch((error) => error.code ?? String(error));
    /** All that code can ask about members. */
    export const asking = service("asking", ({ data }: any) => ({
      async all(who: string) {
        const all = data["core.member"];
        const names = async (records: any) => (await Array.fromAsync(records)).map(({ name }: any) => String(name)).sort();
        return {
          get: await tried(() => all.get(who)),
          name: await tried(async () => (await all.get(who)).name),
          find: await tried(async () => names((await all.find({})).records)),
          each: await tried(() => names(all.each({}))),
          findOne: await tried(async () => (await all.findOne({ id: who }))?.id ?? "nobody"),
          search: await tried(async () => names((await all.find({ where: { name: icontains("ana") } })).records)),
          exists: await tried(() => all.exists({ name: "Ana" })),
          count: await tried(() => all.count()),
          history: await tried(() => all.history(who)),
        };
      },
    }));`,
  "features/members.ts": `import { id, job, route } from "@unpublished/sdk";
    import { asking } from "../actions/ticket.ts";
    export const read = route("GET /read/:who", { handle: ({ params, use }) => use(asking).all(params.who) });
    export const look = route("POST /look/:who", {
      action: "ticket.look", writes: ["ticket"], handle: ({ params, use }) => use(asking).all(params.who) });
    export const open = route("GET /open/:who", { from: "anyone", handle: ({ params, use }) => use(asking).all(params.who) });
    export const asRobot = route("GET /as-robot/:who", {
      from: "anyone", runsAs: "robot", handle: ({ params, use }) => use(asking).all(params.who) });

    const told: unknown[] = [];
    export const heard = route("GET /told", { from: "anyone", limit: "1000 per minute", handle: () => told });
    const input = { who: id("core.member", { required: true }) };
    const run = async ({ input, use }: any) => { told.push(await use(asking).all(input.who)); };
    export const own = job("ticket.asCaller", { input, run });
    export const ofRobot = job("ticket.asRobot", { input, runsAs: "robot", run });
    export const ofMute = job("ticket.asMute", { input, runsAs: "mute", run });
    export const failing = job("ticket.asFailing", { input, async run({ input, data }: any) {
      const { name } = await data["core.member"].get(input.who);
      console.log("a job read a name");
      throw new Error("No letter for " + name);
    } });
    const jobs = { own, ofRobot, ofMute, failing };
    export const start = route("POST /start/:name/:who", { action: "ticket.begin", writes: [],
      handle: ({ params, later }: any) => later(jobs[params.name as keyof typeof jobs], { who: params.who }) });

    /** Tries to change a member, catches what it hears, and goes on. */
    export const change = route("POST /change/:way/:who", { action: "ticket.swap", writes: ["ticket"],
      async handle({ params, data }: any) {
        await data.ticket.create({ name: "Never" });
        const all = data["core.member"];
        const { way, who } = params;
        await (way === "lock" ? all.get(who, { lock: true }) : all[way](...(way === "create" ? [{}] : [who, {}]))).catch(() => {});
        return {};
      } });`,
  "app.config.json": { app: "helpdesk", plugins: ["@unpublished/edge-rest"] },
};
const known = ["lead", "guest", "nameless", "agent"];

test("(S) in a route, a change and a job, code finds the same members with the same fields as REST, and only those of its company", async (t) => {
  const { send, database, workspace, output, link } = await started(t, undefined, {}, files);
  const add = (user: string, roles: readonly string[], name?: string) =>
    addMember(database, workspace, { user, roles, known, ...(name !== undefined && { name }) });
  const anaId = await add(ana, ["lead"], "Ana");
  const tomId = await add(tom, ["guest"], "Tom");
  const kimId = await add(kim, ["nameless"]);
  const elsewhere = await joined(database, randomUUIDv7(), stranger, "lead", "Ana of another company");
  await database.transaction(workspace, ({ build, run }) =>
    run(
      build
        .updateTable("sys_member")
        .set({ state: "inactive" })
        .where("workspace_id", "=", workspace)
        .where("id", "=", kimId),
    ),
  );
  await addOrGiveRoles(database, workspace, { user: tom, roles: ["agent"], known });

  const headers = await link(); // For whoever is not signed in.
  const jsonOf = async (method: string, path: string, as?: string) => {
    const { status, json } = await send(method, path, as === undefined ? { headers } : { as });
    assert.equal(status, 200, `${path}: ${JSON.stringify(json)} ${output.stderr}`);
    return json;
  };
  const overRest = async (as: string, who: string) => ({
    get: await jsonOf("GET", `${members}/${who}`, as),
    history: await jsonOf("GET", `${members}/${who}/.history`, as),
  });
  const everybody = ["Ana", "Tom", "null"];
  const lists = { find: everybody, each: everybody, search: ["Ana"], exists: true, count: 3 };

  // Tom, and somebody who has left and has no name.
  for (const who of [tomId, kimId]) {
    const rest = await overRest(ana, who);
    const expected = { ...rest, name: rest.get.name, findOne: who, ...lists };
    assert.deepEqual(await jsonOf("GET", `/read/${who}`, ana), expected);
    assert.deepEqual(await jsonOf("POST", `/look/${who}`, ana), expected);
    assert.doesNotMatch(JSON.stringify(expected), /core\.roles|inactive|user|state/u);
  }
  // One of another company is as good as none.
  const nobody = {
    get: "data.not_found",
    name: "data.not_found",
    findOne: "nobody",
    history: "data.not_found",
    ...lists,
  };
  for (const who of [elsewhere, randomUUIDv7(), "none"]) {
    const found = await jsonOf("GET", `/read/${who}`, ana);
    assert.deepEqual(found, who === "none" ? { ...nobody, findOne: "input.invalid" } : nobody, who);
  }

  // Tom may see himself, and his roles too.
  const own = await overRest(tom, tomId);
  assert.equal(own.history.entries.length, 2);
  const onlyTom = { find: ["Tom"], each: ["Tom"], search: [], exists: "access.denied", count: 1 };
  assert.deepEqual(await jsonOf("GET", `/read/${tomId}`, tom), { ...own, name: "Tom", findOne: tomId, ...onlyTom });
  assert.deepEqual(await jsonOf("GET", `/read/${anaId}`, tom), { ...nobody, ...onlyTom });
  // Without a grant, one member is as good as none, as in every collection. A list says that it is refused.
  const hidden = ["data.not_found", "access.denied", "access.denied", "data.not_found"];
  await addOrGiveRoles(database, workspace, { user: stranger, roles: ["agent"], known });
  const without = await jsonOf("GET", `/read/${anaId}`, stranger);
  assert.deepEqual([without.get, without.find, without.count, without.history], hidden);

  // An open route has no rights but those of its role. A job has them too, also if Tom has started it.
  const open = await jsonOf("GET", `/open/${tomId}`);
  assert.deepEqual([open.get, open.find, open.count, open.history], Array(4).fill("access.denied"));
  const ofRobot = await jsonOf("GET", `/as-robot/${tomId}`);
  assert.deepEqual([ofRobot.name, ofRobot.find, ofRobot.history.entries.length], ["Tom", [...everybody, "null"], 1]);
  const toldBy = async (name: string, count: number) => {
    assert.equal((await send("POST", `/start/${name}/${tomId}`, { as: tom })).status, 204, output.stderr);
    for (const end = Date.now() + 10_000; ; await pause(25)) {
      const told = await jsonOf("GET", "/told");
      if (told.length === count) {
        return told.at(-1);
      }
      assert.ok(Date.now() < end, output.stderr);
    }
  };
  assert.deepEqual(await toldBy("own", 1), { ...own, name: "Tom", findOne: tomId, ...onlyTom });
  assert.deepEqual(await toldBy("ofRobot", 2), ofRobot);
  assert.equal((await toldBy("ofMute", 3)).get, "data.not_found");
});

test("(S) a field that the reader may not see is an error when code reads it, and a caught refusal of a change saves nothing", async (t) => {
  const { send, database, workspace, rows, output, said } = await started(t, undefined, {}, files);
  const anaId = await addMember(database, workspace, { user: ana, roles: ["lead"], known, name: "Ana" });
  await addMember(database, workspace, { user: kim, roles: ["nameless"], known });
  const { json } = await send("GET", `/read/${anaId}`, { as: kim });
  assert.deepEqual([json.name, json.search, json.count], ["access.field_denied", "access.field_not_readable", 2]);
  assert.equal("name" in json.get, false);

  for (const way of ["create", "update", "delete", "add", "lock"]) {
    const { status, json: answer } = await send("POST", `/change/${way}/${anaId}`, { as: ana });
    assert.deepEqual([status, answer.code], [500, "action.failed"], way);
  }
  assert.deepEqual((await rows()).tickets, []);

  // The name is personal. A job that failed after it read one says so nowhere.
  assert.equal((await send("POST", `/start/failing/${anaId}`, { as: ana })).status, 204);
  await said("ticket.asFailing", "stderr");
  assert.match(output.stdout, /a job read a name/u);
  assert.doesNotMatch(output.stdout + output.stderr, /No letter|Ana/u);
  const { version, name } = (await send("GET", `${members}/${anaId}`, { as: ana })).json;
  assert.deepEqual([version, name], [1, "Ana"]);
});

test("(S) a hook of the app reads members with the rights of whoever asked, and one of a plugin only with a yes of the app", async (t) => {
  const hook = (
    from: string,
  ) => `{ kind: "hook", id: "${from}.look", on: "ticket.hooked", at: "before", async run(ctx, call) {
    const name = ctx.data["core.member"].get(call.input.who).then((member) => member.name).catch((error) => error.code);
    console.log("${from}:", await name);
  } }`;
  const { send, database, workspace, output } = await started(
    t,
    undefined,
    {},
    {
      ...files,
      "app.config.json": { app: "helpdesk", plugins: ["@unpublished/edge-rest", "asker"] },
      "access/roles.ts": files["access/roles.ts"].replaceAll('"ticket.look"', '"ticket.look", "ticket.hooked"'),
      "hooks/app.ts": `// @ts-nocheck
      export const look = ${hook("app")};`,
      "features/hooked.ts": `import { id, route } from "@unpublished/sdk";
      export const hooked = route("POST /hooked", { action: "ticket.hooked", writes: [],
        body: { who: id("core.member", { required: true }) }, handle: () => ({}) });`,
      "node_modules/asker/package.json": { type: "module", exports: "./index.js" },
      "node_modules/asker/plugin.manifest.json": {
        ...{ format: 1, key: "asker", module: "./index.js" },
        hooks: [{ id: "asker.look", on: "ticket.hooked", at: "before" }],
      },
      "node_modules/asker/index.js": `export default { key: "asker", contributes: [${hook("asker")}] };`,
    },
  );
  await addMember(database, workspace, { user: ana, roles: ["lead"], known, name: "Ana" });
  const tomId = await addMember(database, workspace, { user: tom, roles: ["nameless"], known, name: "Tom" });
  for (const [as, name] of [
    [ana, "Tom"],
    [tom, "access.field_denied"],
  ] as const) {
    const before = output.stdout.length;
    const { status, json } = await send("POST", "/hooked", { as, body: { who: tomId } });
    assert.equal(status, 200, `${JSON.stringify(json)} ${output.stderr}`);
    const heard = [...output.stdout.slice(before).matchAll(/^(app|asker): (.*)$/gmu)].map(([line]) => line);
    assert.deepEqual(heard.sort(), [`app: ${name}`, "asker: data.not_found"]);
  }
});

test("(S) nobody makes a ticket with the ID of a member, over REST or in the code of a route, and hears whose it is", async (t) => {
  const { send, database, workspace } = await started(
    t,
    undefined,
    {},
    {
      "app.config.json": files["app.config.json"],
      "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
      export const agent = defineRole("agent", { grants: [allow("ticket.create"), allow("ticket.swap")] });`,
      "features/tickets.ts": `import { route, string } from "@unpublished/sdk";
      export const open = route("POST /open-ticket", { action: "ticket.swap", writes: ["ticket"],
        handle: ({ body, data }: any) => data.ticket.create(body), body: { id: string(), name: string() } });`,
    },
  );
  await addMember(database, workspace, { user: tom, roles: ["agent"], known });
  const anaId = await addMember(database, workspace, { user: ana, roles: ["agent"], known, name: "Ana" });
  const ticketId = randomUUIDv7();
  assert.equal((await send("POST", "/api/v1/tickets", { as: ana, body: { id: ticketId, name: "Ana's" } })).status, 201);
  for (const path of ["/api/v1/tickets", "/open-ticket"]) {
    const [ofMember, ofRecord] = await Promise.all(
      [anaId, ticketId].map((id) => send("POST", path, { as: tom, body: { id, name: "Mine" } })),
    );
    const { request: _, ...said } = ofMember?.json ?? {};
    assert.deepEqual([ofMember?.status, said.code, said.fields], [409, "data.conflict", ["id"]], JSON.stringify(said));
    const { request: __, ...other } = ofRecord?.json ?? {};
    assert.deepEqual(said, other);
  }
});
