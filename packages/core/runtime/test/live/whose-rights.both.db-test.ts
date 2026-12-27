// Whose rights decide what a page hears: those that count for `data` in the code of its route.
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { ana, kim, started } from "../support/app-with-rest.ts";
import { changeOf, listening, messagesOf, ready, until } from "./support/page.ts";

const text = (name: string) => ({ id: `fld_${name}`, name, type: "string", required: false, personal: false });
const files = {
  "app.config.json": {
    ...{ app: "helpdesk", plugins: ["@unpublished/edge-rest", "survey"] },
    mayUse: { survey: ["invoice.read"] },
  },
  "schema/invoice.json": {
    ...{ format: 1, id: "col_invoice", name: "invoice", plural: "invoices", scope: "workspace" },
    fields: [text("name"), text("margin")],
  },
  // Ana sees everything, and Kim no invoice. The role of the route and the plugin do not see the margin.
  "access/roles.ts": `import { allow, defineRole, except } from "@unpublished/sdk";
    export const lead = defineRole("lead", { grants: ["create", "read", "update"].map((verb) => allow("invoice." + verb)) });
    export const guest = defineRole("guest", { grants: [] });
    export const site = defineRole("site", { grants: [allow("invoice.read", { fields: except("margin") })] });`,
  "routes/live.ts": `import { route } from "@unpublished/sdk";
    export const own = route("GET /own", { handle: ({ data }) => data.invoice!.changes() });
    export const site = route("GET /site", { runsAs: "site", handle: ({ data }) => data.invoice!.changes() });`,
  "node_modules/survey/package.json": { type: "module", exports: "./index.js" },
  "node_modules/survey/plugin.manifest.json": {
    ...{ format: 1, framework: "~0.0.0", key: "survey", module: "./index.js", routes: [{ name: "GET /survey" }] },
    runsAs: { role: "survey.system", grants: [{ right: "invoice.read", fields: { except: ["margin"] } }] },
  },
  "node_modules/survey/index.js": `import { definePlugin, route } from "@unpublished/sdk";
    export default definePlugin({ key: "survey", contributes: [
      route("GET /survey", { handle: ({ data }) => data.invoice.changes() }),
    ] });`,
};

test("(S) a page hears what the role of its route or its plugin may read, and not what its reader could read alone", async (t) => {
  const { send, database, workspace, port } = await started(t, undefined, {}, files);
  for (const [user, role] of [
    [ana, "lead"],
    [kim, "guest"],
  ] as const) {
    await addMember(database, workspace, { user, roles: [role], known: ["lead", "guest"] });
  }
  const page = (path: string, user: string) => listening(t, port, path, { Authorization: `Bearer ${user}` });
  const own = await page("/own", ana);
  const held = {
    "a role that sees less": await page("/site", ana),
    "a role that sees more": await page("/site", kim),
    "a plugin": await page("/survey", ana),
  };
  const haveHeard = (message: string, pages: readonly (typeof own)[]) =>
    until(
      () => pages.every((one) => messagesOf(one).includes(message)),
      () => pages.map(({ heard }) => heard.text),
    );

  const { json: invoice } = await send("POST", "/api/v1/invoices", { as: ana, body: { name: "a", margin: "1" } });
  const id = String(invoice.id);
  await haveHeard(changeOf(id), [own, ...Object.values(held)]);
  for (const [version, body] of [
    [1, { margin: "2" }],
    [2, { name: "b" }],
  ] as const) {
    const headers = { "If-Match": `"${version}"` };
    const { status } = await send("PATCH", `/api/v1/invoices/${id}`, { as: ana, headers, body });
    assert.equal(status, 200);
    await haveHeard(changeOf(id, version + 1), [own]);
  }
  await haveHeard(changeOf(id, 3), Object.values(held));
  for (const [whose, one] of Object.entries(held)) {
    assert.deepEqual(messagesOf(one), [ready, changeOf(id), changeOf(id, 3)], whose);
  }
});
