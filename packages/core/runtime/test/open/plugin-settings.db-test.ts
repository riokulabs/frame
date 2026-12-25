// What a plugin brings runs with the settings of that plugin, whatever its package is called (RFC 11, RFC 23).
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { type DatabaseOptions, expand, makeTestDatabase } from "@unpublished/database";
import { openApp, type PreparedApp, prepareApp } from "@unpublished/runtime";
import { ana, joined, known, started } from "../support/app-with-rest.ts";
import { atEnd } from "../support/at-end.ts";
import { address, appWith, example, migrated } from "../support/example-app.ts";

const [workspaceId, member] = ["019b0000-0000-7000-8000-0000000000aa", "019b0000-0000-7000-8000-0000000000a1"];
const text = process.env.TEST_DATABASE ?? assert.fail("Run this test with: node --run test:db");
const { password, ...place }: Omit<DatabaseOptions, "name" | "password"> & { password: string } = JSON.parse(text);
const server = { ...place, tls: false as const, password: { reveal: () => password } };
const contracts = join(import.meta.dirname, "../../../contracts");

/** Its package is called otherwise than its key. */
const plugin = (name: string, key: string, code: string) => ({
  [`node_modules/${name}/package.json`]: { type: "module" },
  [`node_modules/${name}/plugin.manifest.json`]: {
    ...{ format: 1, key, module: "./index.js", schema: [`${key}.note`], actions: [`${key}.note.tell`] },
    ...{
      hooks: [{ id: `${key}.look`, on: "team.create", at: "before" }],
      settings: { type: "object", properties: { sender: { type: "string" } } },
    },
  },
  [`node_modules/${name}/index.js`]: code,
  [`node_modules/${name}/schema/note.json`]: {
    ...{ format: 1, id: "col_note", name: `${key}.note`, plural: "notes", scope: "workspace" },
    fields: [{ id: "fld_text", name: "text", type: "string", personal: false }],
  },
});
const telling = `summary: "Tells it", input: {}, risk: "low",
  output: { sender: { type: "string", settings: { max: 100 }, filled: true } },
  async run(ctx) { return { sender: ctx.settings.get("sender") }; }`;
const rights = ["team.create", "team.tell", "csat.note.tell", "mail.note.tell", "own.note.tell"];
const codeOf = (key: string) => `
  export default { key: "${key}",
    contributes: [{ kind: "action", name: "${key}.note.tell", ${telling} },
      { kind: "hook", id: "${key}.look", on: "team.create", at: "before",
      async run(ctx) { globalThis.heard.push(ctx.settings.get("sender")); } }] };`;

/** What the hooks heard. They run in this process. */
const heard: unknown[] = [];
Object.assign(globalThis, { heard });

/** On a database of its own. The key of one plugin is the package of another, and a third has the package "app". */
async function opened(t: TestContext, change: (app: PreparedApp) => PreparedApp = (app) => app) {
  const folder = await appWith({
    ...{ ...example, "package.json": { type: "module" } },
    "app.config.json": {
      ...{ app: "helpdesk", plugins: ["@kite/csat", "csat", "app"] },
      settings: { csat: { sender: "of csat" }, mail: { sender: "of mail" }, own: { sender: "of own" } },
    },
    "access/roles.js": `import { allow, defineRole } from "@unpublished/contracts";
      export const agent = defineRole("agent", { grants: ${JSON.stringify(rights)}.map((right) => allow(right)) });`,
    ...{ ...plugin("@kite/csat", "csat", codeOf("csat")), ...plugin("csat", "mail", codeOf("mail")) },
    ...plugin("app", "own", codeOf("own")),
    "actions/team.js": `export const tell = { kind: "action", name: "team.tell", ${telling} };`,
  });
  mkdirSync(join(folder, "node_modules/@unpublished"), { recursive: true });
  symlinkSync(contracts, join(folder, "node_modules/@unpublished/contracts"));
  const prepared = await prepareApp(await migrated(folder), {
    ...{ ...address, APP__CORE__DATABASE_ENGINE: server.engine },
    ...{ APP__CORE__DATABASE_PASSWORD: "env:ITS_PASSWORD", ITS_PASSWORD: "not used" },
  });
  assert.ok(prepared.ok, JSON.stringify(prepared));
  const app = change(prepared.value);
  const made = await makeTestDatabase({ ...server, name: { postgres: "postgres", mariadb: "mysql" }[server.engine] });
  atEnd(t, made.remove);
  const database = { ...server, name: made.name };
  const run = await expand({ database, history: app.history });
  assert.ok(run.ok, JSON.stringify(run));
  const { runner, close } = await openApp(app, {
    database,
    principalsOf: async () => [{ kind: "member", member, roles: ["agent"] }],
    report: () => {},
  });
  atEnd(t, close);
  heard.length = 0;
  return (action: string, input: object) =>
    runner.runAction({ workspaceId, asker: { kind: "member", member }, action, input, cause: "request" });
}

test("an action and a hook of a plugin get its settings, also when its key is not the name of its package", async (t) => {
  const ask = await opened(t);
  const told = await Promise.all(["csat", "mail", "own"].map((key) => ask(`${key}.note.tell`, {})));
  assert.deepEqual(
    told.map((answer) => (answer.ok ? answer.output : answer.code)),
    [{ sender: "of csat" }, { sender: "of mail" }, { sender: "of own" }],
  );
  const saved = await ask("team.create", { name: "Day" });
  assert.equal(saved.ok ? "saved" : saved.code, "saved");
  assert.deepEqual(heard.sort(), ["of csat", "of mail", "of own"]);
  // An action of the app itself has no settings, so it gets none of a plugin either.
  const ofApp = await ask("team.tell", {});
  assert.equal(ofApp.ok ? ofApp.output["sender"] : ofApp.code, "action.failed");
});

test("a hook of a plugin that the app does not have fails before it runs, and nothing is saved", async (t) => {
  const run = async () => {
    heard.push("ran");
  };
  const hook = { kind: "hook", id: "stranger.look", on: "team.create", at: "before", run };
  const ask = await opened(t, (app) => ({ ...app, hooks: [{ owner: "stranger", place: "stranger", hook }] }));
  const answer = await ask("team.create", { name: "Day" });
  assert.deepEqual([answer.ok ? "saved" : answer.code, heard], ["action.failed", []]);
});

test("REST and an action of another plugin each have their own setting in one running app", async (t) => {
  const settings = { rest: { off: ["team.create"] }, csat: { sender: "of csat" } };
  const { send, workspace, database } = await started(
    t,
    known,
    {},
    {
      "app.config.json": { app: "helpdesk", plugins: ["@unpublished/edge-rest", "@kite/csat"], settings },
      ...plugin("@kite/csat", "csat", codeOf("csat")),
      "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
      const all = ["team.create", "team.read", "csat.note.tell"];
      export const agent = defineRole("agent", { grants: all.map((right) => allow(right)) });
      export const guest = defineRole("guest", { grants: [] });`,
    },
  );
  await joined(database, workspace, ana, "agent");
  const told = await send("POST", "/api/v1/csat/notes/tell", { as: ana });
  assert.deepEqual([told.status, told.json], [200, { sender: "of csat" }]);
  assert.equal((await send("GET", "/api/v1/teams", { as: ana })).status, 200);
  // The address is there for reading, and has no way to create any more.
  const made = await send("POST", "/api/v1/teams", { as: ana, body: { name: "Night" } });
  assert.deepEqual([made.status, made.json.code], [405, "request.wrong_method"]);
});
