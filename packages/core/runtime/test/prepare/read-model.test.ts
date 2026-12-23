import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { prepareApp, readModel } from "@unpublished/runtime";
import { address, appWith, example, migrated } from "../support/example-app.ts";

test("RFC 20 rule 4: readModel gives the model, runs no code and reads no secret", async () => {
  const writes = 'import { writeFileSync } from "node:fs"; writeFileSync(new URL("ran", import.meta.url), "");';
  const app = await appWith({
    ...example,
    "package.json": { type: "module" },
    "app.config.json": { app: "helpdesk", plugins: ["mail"], settings: { mail: { password: "env:NOBODY" } } },
    "actions/reply.js": `${writes} export const reply = 1;`,
    "node_modules/mail/package.json": { type: "module" },
    "node_modules/mail/index.js": writes,
    "node_modules/mail/plugin.manifest.json": {
      ...{ format: 1, key: "mail", module: "./index.js" },
      settings: { type: "object", properties: { password: { type: "string", secret: true } }, required: ["password"] },
    },
  });
  const read = await readModel(app);
  assert.ok(read.ok, JSON.stringify(read));
  assert.deepEqual(
    read.value.model.collections.map(({ name }) => name),
    ["customer", "message", "team", "ticket"],
  );
  assert.deepEqual(
    ["actions/ran", "node_modules/mail/ran"].map((file) => existsSync(join(app, file))),
    [false, false],
  );
  // The secret is needed as soon as the app is to run.
  const prepared = await prepareApp(await migrated(app), address);
  assert.deepEqual(prepared.ok ? [] : prepared.problems.map(({ code }) => code), ["settings.secret_missing"]);
});

test("RFC 20 rule 4: readModel reads the schema only of an app that can be used", async () => {
  const wrong = { "schema/ticket.json": "{" };
  const unlocked = await readModel(
    await appWith({ ...wrong, "app.config.json": { app: "helpdesk", plugins: "mail" } }),
  );
  assert.deepEqual(unlocked.ok ? [] : [unlocked.problems.map(({ code }) => code), unlocked.notRun], [
    ["app.invalid_config"],
    ["schema"],
  ]);
  const read = await readModel(await appWith({ ...example, ...wrong }));
  assert.deepEqual(read.ok ? [] : [read.problems.map(({ code }) => code), read.notRun], [["schema.invalid_json"], []]);
});

test("RFC 20 rule 10: packages gives the package of each plugin by the key of the plugin", async () => {
  const read = await readModel(
    await appWith({
      ...example,
      "app.config.json": { app: "helpdesk", plugins: ["@acme/mail-plugin"] },
      "node_modules/@acme/mail-plugin/package.json": { type: "module" },
      "node_modules/@acme/mail-plugin/plugin.manifest.json": { format: 1, key: "mail", module: "./index.js" },
    }),
  );
  assert.deepEqual(read.ok ? read.value.packages : read.problems, { mail: "@acme/mail-plugin" });
});

/** The files of a plugin that brings one collection, which it lists in its manifest. */
const pluginFiles = (name: string, key: string, more: object = {}, schema: unknown = noteOf(key)) => ({
  [`node_modules/${name}/package.json`]: { type: "module" },
  [`node_modules/${name}/plugin.manifest.json`]: {
    ...{ format: 1, key, module: "./index.js", schema: [`${key}.note`] },
    ...more,
  },
  [`node_modules/${name}/schema/note.json`]: schema,
});
const text = { id: "fld_text", name: "text", type: "text" };
const noteOf = (key: string) => ({
  ...{ format: 1, id: "col_note", name: `${key}.note`, plural: "notes", scope: "workspace" },
  fields: [text],
});
const withPlugins = (...plugins: string[]) => ({ "app.config.json": { app: "helpdesk", plugins } });
const placesOf = (problems: readonly { where: readonly unknown[] }[]) => problems.map(({ where }) => where);

test("RFC 20 rules 6 and 10: each enabled plugin brings its collections and stands in `packages`", async () => {
  // Both provide the same capability, and the app chooses one. The third has no collection.
  const provides = { provides: { "comm.mail": "1.0.0" } };
  const app = await appWith({
    ...example,
    "app.config.json": { app: "helpdesk", plugins: ["@kite/ses", "smtp", "plain"], providers: { "comm.mail": "smtp" } },
    ...pluginFiles("@kite/ses", "ses", provides),
    ...pluginFiles("smtp", "smtp", provides),
    "node_modules/plain/package.json": { type: "module" },
    "node_modules/plain/plugin.manifest.json": { format: 1, key: "plain", module: "./index.js" },
  });
  const read = await readModel(app);
  assert.ok(read.ok, JSON.stringify(read));
  assert.deepEqual(
    read.value.model.collections.map(({ owner, name }) => [owner, name]),
    [
      ["app", "customer"],
      ["app", "message"],
      ["ses", "ses.note"],
      ["smtp", "smtp.note"],
      ["app", "team"],
      ["app", "ticket"],
    ],
  );
  assert.deepEqual(read.value.packages, { ses: "@kite/ses", smtp: "smtp", plain: "plain" });
  // Nothing is wrong, and the warnings are there: those of the app first (rule 9).
  assert.deepEqual(placesOf(read.value.warnings), [
    [{ file: "schema/message.json", place: "fields[0]" }],
    [{ plugin: "@kite/ses", file: "schema/note.json", place: "fields[0]" }],
    [{ plugin: "smtp", file: "schema/note.json", place: "fields[0]" }],
  ]);
});

test("S-011.2: of two installed copies of a plugin, the schema files come from the one whose code runs", async () => {
  const copy = (folder: string, version: string, field: string) => ({
    ...pluginFiles(`${folder}mail`, "mail", {}, { ...noteOf("mail"), fields: [{ ...text, name: field }] }),
    [`node_modules/${folder}mail/package.json`]: { type: "module", version },
    [`node_modules/${folder}mail/index.js`]:
      'import { writeFileSync } from "node:fs"; writeFileSync(new URL("ran", import.meta.url), ""); export default { key: "mail" };',
  });
  const app = await appWith({
    ...example,
    ...withPlugins("chat", "mail"),
    ...pluginFiles("chat", "chat"),
    "node_modules/chat/index.js": 'export default { key: "chat" };',
    // As package managers do it when `chat` needs another version than the app.
    ...copy("", "1.0.0", "fromTheApp"),
    ...copy("chat/node_modules/", "2.0.0", "fromTheOther"),
  });
  const prepared = await prepareApp(app, {}, { outside: false });
  assert.ok(prepared.ok, JSON.stringify(prepared));
  const ran = ["mail", "chat/node_modules/mail"].map((folder) => existsSync(join(app, "node_modules", folder, "ran")));
  assert.deepEqual(ran, [true, false]);
  const note = prepared.value.model.collections.find(({ name }) => name === "mail.note");
  assert.deepEqual(
    note?.fields.map(({ name }) => name),
    ["fromTheApp"],
  );
});

test("RFC 20 rule 7: mistakes in the files of the app and of its plugins are all given, those of the app first", async () => {
  // The keys and the list of the app have another order than the names of the packages.
  const files = {
    ...withPlugins("b-mail", "a-chat", "c-fine"),
    ...pluginFiles("b-mail", "mail", {}, "{"),
    ...pluginFiles("a-chat", "talk", {}, { ...noteOf("talk"), scope: "all" }),
    // Right by itself. Its manifest names another collection, which only merging would see.
    ...pluginFiles("c-fine", "fine", { schema: ["fine.other"] }),
  };
  const ofPlugins = [
    [{ plugin: "a-chat", file: "schema/note.json", place: "scope" }],
    [{ plugin: "b-mail", file: "schema/note.json" }],
  ];
  const problemsWith = async (more: object) => {
    const read = await readModel(await appWith({ ...example, ...files, ...more }));
    return read.ok ? [] : [placesOf(read.problems), read.notRun];
  };
  assert.deepEqual(await problemsWith({ "schema/ticket.json": "{" }), [
    [[{ file: "schema/ticket.json" }], ...ofPlugins],
    [],
  ]);
  assert.deepEqual(await problemsWith({}), [ofPlugins, []]);
  assert.deepEqual(await problemsWith({ ...withPlugins("c-fine"), "schema/ticket.json": "{" }), [
    [[{ file: "schema/ticket.json" }]],
    [],
  ]);
});

test("RFC 20 rule 8: the collections of a plugin are compared with its manifest", async () => {
  const files = { ...withPlugins("mail"), ...pluginFiles("mail", "mail", { schema: undefined }) };
  const read = await readModel(await appWith({ ...example, ...files }));
  assert.deepEqual(read.ok ? [] : read.problems.map(({ code, where }) => [code, where]), [
    ["schema.manifest_mismatch", [{ plugin: "mail", file: "schema/note.json", place: "name" }]],
  ]);
});

test("RFC 49 rules 6 and 8: a plugin adds a field, and its manifest is compared with the file", async () => {
  const addition = { format: 1, extends: "ticket", fields: [{ id: "fld_skip", name: "skip", type: "boolean" }] };
  const readWith = async (inManifest: object) => {
    const files = pluginFiles("@acme/csat", "csat", { schema: [], ...inManifest }, addition);
    return readModel(await appWith({ ...example, ...withPlugins("@acme/csat"), ...files }));
  };
  const read = await readWith({ extends: { ticket: ["skip"] } });
  assert.ok(read.ok, JSON.stringify(read));
  const ticket = read.value.model.collections.find(({ name }) => name === "ticket");
  assert.equal(ticket?.fields.at(-1)?.name, "csat_skip");
  const wrong = await readWith({});
  assert.deepEqual(wrong.ok ? [] : wrong.problems.map(({ code, where }) => [code, where]), [
    ["schema.manifest_mismatch", [{ plugin: "@acme/csat", file: "schema/note.json", place: "extends" }]],
  ]);
});

test("RFC 13 rule 90: the yes in `mayHold` belongs to a package, and not to the key of its plugin", async () => {
  const note = { ...noteOf("mail"), fields: [{ id: "fld_to", name: "to", type: "relation", target: "ticket" }] };
  const codesWith = async (mayHold: unknown) => {
    const config = { app: "helpdesk", plugins: ["@acme/mail"], ...(mayHold === undefined ? {} : { mayHold }) };
    const files = { "app.config.json": config, ...pluginFiles("@acme/mail", "mail", {}, note) };
    const read = await readModel(await appWith({ ...example, ...files }));
    return read.ok ? [] : read.problems.map(({ code }) => code);
  };
  assert.deepEqual(await codesWith({ "@acme/mail": ["ticket"] }), []);
  for (const mayHold of [undefined, { mail: ["ticket"] }, { "@kite/mail": ["ticket"] }]) {
    assert.deepEqual(await codesWith(mayHold), ["schema.needs_yes"]);
  }
  // A package that is not enabled has no effect, also with a name that is no collection.
  assert.deepEqual(await codesWith({ "@acme/mail": ["ticket"], "not-there": ["nothing"] }), []);
});
