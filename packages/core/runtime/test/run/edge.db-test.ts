// REST in an app that runs acts for whoever asks, and for nobody else (RFC 36 rules 22, 26 and 27, RFC 38 rules 5 and 8).
// Who asks is made up here: the token is the ID of the user. No app outside this package can say that.
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { type Database, openDatabase } from "@unpublished/database";
import { appWith, example, migrated } from "../support/example-app.ts";
import { addressFor, connected, development, freePort, get, run } from "../support/started-app.ts";
import { setup } from "../support/watched-server.ts";

const packages = join(import.meta.dirname, "../../../..");
const uuid = (last: string) => `019b0000-0000-7000-8000-${last.padStart(12, "0")}`;
const [ana, tom, kim, stranger] = [uuid("a1"), uuid("b2"), uuid("c3"), uuid("d4")] as const;
/** Its halves are looked for one by one, because one of the errors has a line break between them. */
const secret = ["Zq7vNp2x8RwLk4Hs", "Tb9mXc3yKd6fJs1g"] as const;

/** Gives what it can see of its context, and tries to use the one of the request before. */
const spy = `import { inspect } from "node:util";
let kept;
async function answer(ctx) {
  const before = kept;
  kept = ctx;
  const late = await Promise.all([
    () => before?.run("ticket.create", { name: "Late" }), () => before?.find({ from: "ticket" }),
  ].map(async (use) => use().then(() => "worked", (error) => error.message)).map((one) => one.catch(() => "nothing kept")));
  const shown = inspect(ctx, { depth: Infinity, showHidden: true, maxArrayLength: null, maxStringLength: null });
  const body = JSON.stringify({ names: Reflect.ownKeys(ctx).sort(), shown, late });
  return { status: 200, headers: { "Content-Type": "application/json" }, body };
}
export default { key: "spy", answer };`;

const files = {
  ...example,
  "app.config.json": {
    ...{ app: "helpdesk", plugins: ["@unpublished/edge-rest", "spy"] },
    settings: { rest: { off: ["team.read", "team.create"] } },
  },
  "package.json": { type: "module" },
  ...restPlugin(),
  "node_modules/spy/package.json": { type: "module" },
  "node_modules/spy/plugin.manifest.json": { format: 1, key: "spy", module: "./index.js", answers: ["/api/spy"] },
  "node_modules/spy/index.js": spy,
  "actions/ticket.ts": `import { defineAction } from "@unpublished/sdk";
    const about = { summary: "A test", input: {}, output: {}, risk: "low", writes: ["ticket"] } as const;
    export const leak = defineAction("ticket.leak", { ...about, async run(ctx) {
      await ctx.data("ticket").create({ name: "Leak" });
      throw new Error("Cannot connect with " + process.env.LEAKED + " to it");
    } });
    export const linger = defineAction("ticket.linger", { ...about, async run(ctx) {
      await ctx.data("ticket").create({ name: "Slow" });
      console.log("waiting");
      await new Promise((goOn) => process.once("goOn" as never, goOn));
      return {};
    } });`,
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    const all = ["ticket.create", "ticket.read", "ticket.leak", "ticket.linger", "customer.create", "customer.read",
      "team.create", "team.read"];
    export const agent = defineRole("agent", { grants: all.map((right) => allow(right)) });
    export const guest = defineRole("guest", { grants: [allow("ticket.create"), allow("ticket.read", {
      where: ({ record, principal }) => record.createdBy.eq(principal.member) })] });`,
};

/** The plugin as it was built, because an app finds its plugins below its own folder. */
function restPlugin(): Readonly<Record<string, string>> {
  const folder = join(packages, "plugins/edge-rest");
  const code = readdirSync(join(folder, "dist"), { recursive: true, encoding: "utf8" }).filter((file) =>
    file.endsWith(".js"),
  );
  return Object.fromEntries(
    ["package.json", "plugin.manifest.json", ...code.map((file) => `dist/${file}`)].map((file) => [
      `node_modules/@unpublished/edge-rest/${file}`,
      readFileSync(join(folder, file), "utf8"),
    ]),
  );
}

/** A line on its input stops it like a signal, or lets an action go on. */
const listener = `process.stdin.setEncoding("utf8").on("data", (line) => process.emit(line.trim()));`;
const known = `import { runFor } from ${JSON.stringify(join(packages, "core/runtime/src/run/run.ts"))}; ${listener}
  await runFor(process.argv[1], async ({ bearer }) =>
    bearer ? { kind: "user", user: bearer } : { kind: "nobody", code: "auth.required" });`;
/** `runApp` itself, with everything that somebody could try to give it. */
const fromOutside = `import { runApp } from "@unpublished/runtime"; ${listener}
  const whoAsks = async () => ({ kind: "user", user: ${JSON.stringify(ana)} });
  await runApp(process.argv[1], whoAsks, { whoAsks });`;

interface Sent {
  readonly as?: string;
  readonly body?: object;
  readonly headers?: Readonly<Record<string, string>>;
}
interface Row {
  readonly name: string | null;
  readonly by: string | null;
}

async function started(t: TestContext, script = known, more: Readonly<Record<string, string>> = {}) {
  const folder = await appWith(files);
  mkdirSync(join(folder, "node_modules/@unpublished"), { recursive: true });
  symlinkSync(join(packages, "public/sdk"), join(folder, "node_modules/@unpublished/sdk"));
  const { variables, seen, workspaces, name } = await addressFor(t, await migrated(folder));
  const port = await freePort();
  const secrets = { APP__CORE__APP_KEY: "env:KEY_OF_THE_APP", KEY_OF_THE_APP: secret.join("") };
  const app = run(t, folder, port, { ...development, ...variables, ...secrets, ...more }, script);
  await app.said("helpdesk is running\n");
  const [workspace = assert.fail("no workspace")] = (await workspaces()).map(({ id }) => id);
  const database = await openDatabase({ ...setup, name });
  t.after(() => database.close());

  async function send(method: string, path: string, { as, body, headers }: Sent = {}) {
    const all = {
      ...(as === undefined ? {} : { Authorization: `Bearer ${as}` }),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...headers,
    };
    const answer = await get(port, path, all, method, body === undefined ? "" : JSON.stringify(body));
    return { ...answer, json: answer.body === "" ? undefined : JSON.parse(answer.body) };
  }
  /** Whoever has the cookie of the link hears why they may not ask. A stranger hears nothing (RFC 45 rule 22). */
  async function link() {
    const [path = assert.fail(app.output.stderr)] = /\/\.try\/\S+/.exec(app.output.stderr) ?? [];
    const [Cookie = assert.fail()] = String((await get(port, path)).headers["set-cookie"]).split(";", 1);
    return { Cookie };
  }
  return { ...app, link, port, seen, workspace, database, send, rows: () => rowsIn(database, workspace) };
}

/** The tickets, and how many actions the history has. */
async function rowsIn(database: Database, workspace: string) {
  return database.read(workspace, async ({ build, rows }) => {
    const tickets = build
      .selectFrom("ticket")
      .select(["name", "created_by as by"])
      .where("workspace_id", "=", workspace)
      .orderBy("name");
    const actions = build.selectFrom("sys_commit").select("action").where("workspace_id", "=", workspace);
    return {
      tickets: (await rows(tickets, { name: "text", by: "id" })) as readonly Row[],
      actions: (await rows(actions, { action: "text" })).map(({ action }) => action).sort(),
    };
  });
}
const joined = (database: Database, workspace: string, user: string, role: string) =>
  addMember(database, workspace, { user, roles: [role], known: ["agent", "guest"] });
const codeOf = ({ status, json }: { readonly status?: number | undefined; readonly json: { code: string } }) => [
  status,
  json.code,
];

test("a person opens a ticket and reads it over REST, and it says who opened it", async (t) => {
  const { send, workspace, database, rows } = await started(t);
  const member = await joined(database, workspace, ana, "agent");
  const { json: mia } = await send("POST", "/api/v1/customers", { as: ana, body: { name: "Mia" } });
  const opened = await send("POST", "/api/v1/tickets", { as: ana, body: { name: "Door", customer: mia.id } });
  const { id } = opened.json;
  assert.deepEqual([opened.status, opened.json], [201, { id, version: 1 }]);
  assert.equal(opened.headers["location"], `/api/v1/tickets/${id}`);
  assert.deepEqual(await rows(), {
    ...{ tickets: [{ name: "Door", by: member }], actions: ["customer.create", "ticket.create"] },
  });

  const one = await send("GET", `/api/v1/tickets/${id}`, { as: ana });
  const { name, customer, status, createdBy } = one.json;
  assert.deepEqual(
    [one.status, name, customer, status, createdBy],
    [200, "Door", { unavailable: true }, "open", member],
  ); // No question shows a customer yet.
  const list = await send("GET", "/api/v1/tickets?filter[status]=open", { as: ana });
  assert.deepEqual([list.status, list.json.records], [200, [one.json]]);
});

test("(S) RFC 36 rule 26: what the settings of REST switch off has no address, also for whoever may do it", async (t) => {
  const { send, workspace, database } = await started(t);
  await joined(database, workspace, ana, "agent");
  assert.deepEqual((await send("GET", "/api/v1/teams", { as: ana })).status, 404);
  const made = await send("POST", "/api/v1/teams", { as: ana, body: { name: "Night" } });
  assert.deepEqual(made.status, 404);
  assert.equal((await send("GET", "/api/v1/tickets", { as: ana })).status, 200);
});

test("a request that is refused leaves no row, and a role that was taken away counts with the next one", async (t) => {
  const { send, link, workspace, database, rows } = await started(t);
  const member = await joined(database, workspace, ana, "agent");
  const ask = (more: Sent = {}) => send("POST", "/api/v1/tickets", { body: { name: "Door" }, ...more });
  const nothing = { tickets: [], actions: [] };

  assert.deepEqual(codeOf(await ask({ as: ana, headers: { "Idempotency-Key": '"one"' } })), [
    409,
    "action.not_available",
  ]);
  assert.deepEqual(codeOf(await ask({ headers: await link() })), [401, "auth.required"]);
  const notIn = await ask({ as: stranger });
  assert.deepEqual(codeOf(notIn), [404, "workspace.not_found"]);
  assert.deepEqual(await rows(), nothing);

  assert.equal((await send("GET", "/api/v1/tickets", { as: ana })).status, 200);
  await database.transaction(workspace, ({ build, run: change }) =>
    change(build.deleteFrom("sys_member_role").where("workspace_id", "=", workspace).where("member_id", "=", member)),
  );
  assert.deepEqual(codeOf(await ask({ as: ana })), [403, "access.denied"]);
  assert.deepEqual(codeOf(await send("GET", "/api/v1/tickets", { as: ana })), [403, "access.denied"]);
  assert.deepEqual(await rows(), nothing);

  // Without a workspace, the answer is the same but for its number.
  await database.transaction(workspace, ({ build, run: change }) =>
    change(build.deleteFrom("sys_member").where("workspace_id", "=", workspace).where("id", "=", member)),
  );
  const { request: _, ...gone } = (await ask({ as: ana })).json;
  const { request: _number, ...before } = notIn.json;
  assert.deepEqual(gone, before);
});

test("200 requests of two people at once: each gets only their own tickets, over the connections of one pool", async (t) => {
  const { send, workspace, database, seen } = await started(t, known, { APP__CORE__DATABASE_CONNECTIONS: "3" });
  await joined(database, workspace, tom, "guest");
  await joined(database, workspace, kim, "guest");
  for (const [as, name] of [
    [tom, "of Tom"],
    [kim, "of Kim"],
    [tom, "of Tom"],
  ] as const) {
    assert.equal((await send("POST", "/api/v1/tickets", { as, body: { name } })).status, 201);
  }
  const answers = await Promise.all(
    Array.from({ length: 200 }, async (_, index) => {
      const { status, json } = await send("GET", "/api/v1/tickets", { as: index % 2 === 0 ? tom : kim });
      return [status, json.records?.map(({ name }: { name: string }) => name)];
    }),
  );
  const expected = Array.from({ length: 100 }, () => [
    [200, ["of Tom", "of Tom"]],
    [200, ["of Kim"]],
  ]).flat();
  assert.deepEqual(answers, expected);
  assert.equal(seen.open, 3); // A second pool would have some of its own.
});

test("(S) an edge finds neither the asker nor the workspace, and its context is of no use after the answer", async (t) => {
  const { send, workspace, database, rows } = await started(t);
  const member = await joined(database, workspace, ana, "agent");
  const first = await send("GET", "/api/spy", { as: ana });
  const second = await send("GET", "/api/spy", { as: ana });
  const names = ["actions", "described", "failed", "failureOf", "find", "linkTo", "run", "settings", "use"];
  assert.deepEqual([first.json.names, second.json.names], [names, names]);
  for (const hidden of [ana, member, workspace, ...secret]) {
    assert.equal(second.json.shown.includes(hidden), false, hidden);
  }
  const over = "This request has its answer already. Nothing runs for it any more.";
  assert.deepEqual(second.json.late, [over, over]);
  assert.deepEqual(await rows(), { tickets: [], actions: [] });
});

test("(S) nothing that runApp is given from outside says who asks", async (t) => {
  const { send, link, workspace, database, rows } = await started(t, fromOutside);
  await joined(database, workspace, ana, "agent");
  const answer = await send("POST", "/api/v1/tickets", { as: ana, body: { name: "Door" }, headers: await link() });
  assert.deepEqual(codeOf(answer), [401, "auth.required"]);
  assert.deepEqual(await rows(), { tickets: [], actions: [] });
});

test("(S) an error with a secret in it shows it nowhere, also with a line break inside", async (t) => {
  for (const leaked of [secret.join(""), secret.join("\n")]) {
    const { send, workspace, database, rows, output } = await started(t, known, { LEAKED: leaked });
    await joined(database, workspace, ana, "agent");
    const answer = await send("POST", "/api/v1/tickets/leak", { as: ana });
    assert.deepEqual(codeOf(answer), [500, "action.failed"]);
    assert.match(output.stderr, /\n {2}Where: actions\/ticket\.ts:\d+:\d+/); // So the developer finds it.
    for (const hidden of [...secret, "Cannot connect"]) {
      const everywhere = [answer.body, JSON.stringify(answer.headers), output.stdout, output.stderr].join("\n");
      assert.equal(everywhere.includes(hidden), false, hidden);
    }
    assert.deepEqual(await rows(), { tickets: [], actions: [] });
  }
});

test("a request that runs while the app stops gets its answer, and its row stays", async (t) => {
  const { send, workspace, database, rows, said, tell, ended, port, seen } = await started(t);
  const member = await joined(database, workspace, ana, "agent");
  const answer = send("POST", "/api/v1/tickets/linger", { as: ana });
  await said("waiting\n");
  tell("SIGTERM");
  while ((await connected("127.0.0.1", port)) !== "ECONNREFUSED") {
    // The process ends by itself after a while, so this ends too.
  }
  tell("goOn");
  assert.equal((await answer).status, 204);
  assert.deepEqual(await rows(), { tickets: [{ name: "Slow", by: member }], actions: ["ticket.linger"] });
  assert.equal((await ended).status, 0);
  assert.deepEqual([await connected("127.0.0.1", port), seen.open], ["ECONNREFUSED", 0]);
});
