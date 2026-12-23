// The role of a plugin, from its manifest and the yes in app.config.json (RFC 22 rules 17 to 22).
import assert from "node:assert/strict";
import { test } from "node:test";
import { prepareApp } from "@unpublished/runtime";
import { appWith, example } from "../support/example-app.ts";

const asks = (...grants: unknown[]) => ({ runsAs: { role: "mail.system", grants } });
/** An app with one plugin, which has the key "mail". */
const appOf = (manifest: object, config: object = {}, { name = "@kite/mail", code = {} } = {}) =>
  appWith({
    ...example,
    "app.config.json": { app: "helpdesk", plugins: [name], ...config },
    [`node_modules/${name}/package.json`]: { type: "module" },
    [`node_modules/${name}/plugin.manifest.json`]: { format: 1, key: "mail", module: "./index.js", ...manifest },
    [`node_modules/${name}/index.js`]: `export default ${JSON.stringify({ key: "mail", ...code })};`,
  });
const mayDo = async (folder: string) => {
  const prepared = await prepareApp(folder, {});
  assert.ok(prepared.ok, JSON.stringify(prepared));
  const rule = (right: string) => prepared.value.ruleOf([{ kind: "system", roles: ["mail.system"] }], right);
  return ["ticket.read", "ticket.close", "customer.read"].filter((right) => !rule(right).never);
};
const problemsOf = async (folder: string) => {
  const prepared = await prepareApp(folder, {});
  return prepared.ok ? [] : prepared.problems.map(({ code, where }) => [code, ...where]);
};

test("RFC 22 rules 17 and 19: a plugin has the role of its manifest, once the app said yes to its package", async () => {
  const mayUse = { "@kite/mail": ["ticket.read", "customer.read"], "not-enabled": ["ticket.close"] };
  assert.deepEqual(await mayDo(await appOf(asks("ticket.read"), { mayUse })), ["ticket.read"]);
});

test("RFC 22 rule 19: without a yes for exactly this package the app does not start", async () => {
  const refused = (name: string) => [
    ["access.needs_yes", `${name}: plugin.manifest.json: runsAs.grants[0]`],
    ["access.needs_yes", `${name}: plugin.manifest.json: runsAs.grants[1].where`],
  ];
  const manifest = asks("ticket.read", { right: "ticket.close", where: { field: "status", op: "eq", value: "open" } });
  const mayUse = ["ticket.close"];
  const others = { mail: ["ticket.read"], "@other/mail": ["ticket.read"] };
  assert.deepEqual(
    await problemsOf(await appOf(manifest, { mayUse: { "@kite/mail": mayUse, ...others } })),
    refused("@kite/mail"),
  );
  const mayWrite = { "@kite/mail": ["ticket"] };
  assert.equal((await problemsOf(await appOf(asks("ticket.read"), { mayWrite }))).length, 1);
  // Every object has something with this name.
  assert.deepEqual(await problemsOf(await appOf(asks("ticket.read"), { mayUse: {} }, { name: "constructor" })), [
    ["access.needs_yes", "constructor: plugin.manifest.json: runsAs.grants[0]"],
  ]);
});

test("RFC 22 rules 17, 20 and 22: a role in the code, or roles for others in the manifest, stop the app", async () => {
  const mayUse = { "@kite/mail": ["ticket.read"] };
  const inCode = await appOf(asks("ticket.read"), { mayUse }, { code: asks("ticket.read") });
  assert.deepEqual(await problemsOf(inCode), [["plugin.manifest_mismatch", "@kite/mail: runsAs"]]);
  const forOthers = { attributes: {}, restrictions: [], roles: [] };
  assert.deepEqual(
    await problemsOf(await appOf(forOthers)),
    Object.keys(forOthers).map((name) => ["plugin.manifest_mismatch", `@kite/mail: ${name}`]),
  );
  assert.deepEqual(await mayDo(await appOf({}, { mayUse })), []);
});
