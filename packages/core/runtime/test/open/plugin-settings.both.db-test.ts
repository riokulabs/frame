// What a plugin brings runs with the settings of that plugin, whatever its package is called (RFC 11, RFC 23).
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ana, joined, known, started } from "../support/app-with-rest.ts";

import { testServer } from "../support/test-server.ts";

const { password } = testServer;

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
const codeOf = (key: string) => `
  export default { key: "${key}",
    contributes: [{ kind: "action", name: "${key}.note.tell", ${telling} },
      { kind: "hook", id: "${key}.look", on: "team.create", at: "before",
      async run(ctx) { globalThis.heard.push(ctx.settings.get("sender")); } }] };`;

/** What the hooks heard. They run in this process. */
const heard: unknown[] = [];
Object.assign(globalThis, { heard });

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
