// The role of a plugin, from its manifest and the yes in app.config.json (RFC 22 rules 17 to 22).
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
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
    [`node_modules/${name}/plugin.manifest.json`]: {
      format: 1,
      framework: "~0.0.0",
      key: "mail",
      module: "./index.js",
      ...manifest,
    },
    [`node_modules/${name}/index.js`]: `export default ${JSON.stringify({ key: "mail", ...code })};`,
  });
const mayDo = async (folder: string) => {
  const prepared = await prepareApp(folder, {}, { outside: false });
  assert.ok(prepared.ok, JSON.stringify(prepared));
  const rule = (right: string) => prepared.value.ruleOf([{ kind: "system", roles: ["mail.system"] }], right);
  return ["ticket.read", "ticket.close", "customer.read"].filter((right) => !rule(right).never);
};
const problemsOf = async (folder: string) => {
  const prepared = await prepareApp(folder, {}, { outside: false });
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

/** An app without any yes, with a plugin whose action writes tickets. */
const writing = (manifest: object, more = "") => {
  const folder = "node_modules/@kite/mail";
  const parts = 'summary: "Sweeps.", input: {}, output: {}, risk: "low", writes: ["ticket"], run() {}';
  return appWith({
    ...example,
    "app.config.json": { app: "helpdesk", plugins: ["@kite/mail"] },
    [`${folder}/package.json`]: { type: "module" },
    [`${folder}/plugin.manifest.json`]: {
      ...{
        format: 1,
        framework: "~0.0.0",
        key: "mail",
        module: "./index.js",
        actions: ["mail.note.sweep"],
        schema: ["mail.note"],
      },
      ...manifest,
    },
    [`${folder}/index.js`]: `export default { key: "mail", contributes: [{ kind: "action", name: "mail.note.sweep", ${parts} ${more} }] };`,
    [`${folder}/schema/note.json`]: {
      ...{ format: 1, id: "col_note", name: "mail.note", plural: "notes", scope: "workspace" },
      fields: [{ id: "fld_text", name: "text", type: "text", personal: false }],
    },
  });
};
const needsWrite = ["action.write_not_allowed", "mail (@kite/mail): mail.note.sweep: writes[0]"];
const refusedWith = async (folder: string) => {
  const prepared = await prepareApp(folder, {}, { outside: false });
  assert.ok(!prepared.ok);
  return { problems: prepared.problems.map(({ code, where }) => [code, ...where]), notRun: prepared.notRun };
};

test("RFC 20 rule 1: one run asks for every yes that a plugin needs, and with all of them the app starts", async () => {
  const app = await writing(asks("ticket.read", "mail.note.sweep", "ticket.close"));
  assert.deepEqual(await refusedWith(app), {
    problems: [
      needsWrite,
      ["access.needs_yes", "@kite/mail: plugin.manifest.json: runsAs.grants[0]"],
      ["access.needs_yes", "@kite/mail: plugin.manifest.json: runsAs.grants[2]"],
    ],
    notRun: [],
  });
  const yes = { mayWrite: { "@kite/mail": ["ticket"] }, mayUse: { "@kite/mail": ["ticket.read", "ticket.close"] } };
  writeFileSync(join(app, "app.config.json"), JSON.stringify({ app: "helpdesk", plugins: ["@kite/mail"], ...yes }));
  assert.deepEqual(await problemsOf(app), []);
});

test("RFC 20 rule 1: without the yes for writing the app is refused, also if the access rules have no problem", async () => {
  assert.deepEqual(await refusedWith(await writing({})), { problems: [needsWrite], notRun: [] });
});

test("RFC 20 rule 1: with any other problem of an action, the access rules are not read", async () => {
  assert.deepEqual(await refusedWith(await writing(asks("ticket.read"), ', calls: ["ticket.none"]')), {
    problems: [needsWrite, ["action.unknown_call", "mail (@kite/mail): mail.note.sweep: calls[0]"]],
    notRun: ["access"],
  });
});

test("a yes for a package that the app does not have is named where the one of a plugin with a close name is missing", async () => {
  const fixWith = async (mayWrite: object) => {
    const app = await writing({});
    writeFileSync(join(app, "app.config.json"), JSON.stringify({ app: "helpdesk", plugins: ["@kite/mail"], mayWrite }));
    const prepared = await prepareApp(app, {}, { outside: false });
    return prepared.ok ? [] : prepared.problems.map(({ fix }) => fix);
  };
  const add = 'if you want this, add "ticket" to mayWrite["@kite/mail"] in app.config.json.';
  const without = "Otherwise take the plugin out.";
  assert.deepEqual(await fixWith({ "@kite/mial": ["ticket"] }), [
    `${add} If mayWrite["@kite/mial"] is meant for it, correct that name: the app has no such plugin. ${without}`,
  ]);
  assert.deepEqual(await fixWith({ "@kite/survey": ["ticket"] }), [`${add} ${without}`]);
  assert.deepEqual(await fixWith({ "@kite/mail": ["team"] }), [`${add} ${without}`]);
});
