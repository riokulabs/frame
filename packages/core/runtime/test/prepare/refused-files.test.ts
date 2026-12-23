import assert from "node:assert/strict";
import { chmodSync, mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { prepareApp } from "@unpublished/runtime";
import { address, appWith, example, migrated } from "../support/example-app.ts";

const app = (files: Readonly<Record<string, unknown>>) =>
  appWith({ ...example, "package.json": { type: "module" }, ...files });
/** Code that says that it ran. */
const marks = (name: string) => `globalThis.ran = [...(globalThis.ran ?? []), "${name}"];`;
const ran = () => (globalThis as { ran?: string[] }).ran ?? [];
const good = `export const a = { name: "ticket.reply", summary: "x", input: {}, output: {}, risk: "low", run() {} };`;

async function problemsOf(folder: string) {
  const prepared = await prepareApp(folder, {}, { outside: false });
  return prepared.ok ? [] : prepared.problems.map(({ code, where }) => [code, ...where]);
}

test("RFC 20 rules 12, 13 and 16: what nobody loads from actions is named, and none of it runs", async () => {
  const outside = await app({ "x.js": marks("outside") });
  const folder = await app({
    "actions/good.ts": good,
    "actions/.hidden.ts": marks("hidden"),
    "actions/.git/x.ts": marks("git"),
    "actions/README.md": "",
    "actions/sub/x.d.ts": marks("types"),
    "actions/x.json": "{}",
    "actions/x.mts": marks("mts"),
    "actions/x.cjs": marks("cjs"),
    "actions/type.ts": "export type Only = string;",
    "actions/two\nlines.md": "",
  });
  symlinkSync(join(outside, "x.js"), join(folder, "actions/file.js"));
  symlinkSync(join(folder, "actions/good.ts"), join(folder, "actions/inside.ts"));
  symlinkSync(outside, join(folder, "actions/folder"));
  assert.deepEqual(await problemsOf(folder), [
    ["app.unexpected_file", "actions/README.md"],
    ["app.unexpected_file", "actions/file.js"],
    ["app.unexpected_file", "actions/folder"],
    ["app.unexpected_file", "actions/inside.ts"],
    ["app.unexpected_file", "actions/sub/x.d.ts"],
    ["app.unexpected_file", 'actions/"two\\nlines.md"'],
    ["app.unexpected_file", "actions/x.cjs"],
    ["app.unexpected_file", "actions/x.json"],
    ["app.unexpected_file", "actions/x.mts"],
    ["app.load_failed", "actions/type.ts"],
  ]);
  assert.deepEqual(ran(), []);
});

test("RFC 20 rule 13: a hidden file or folder alone is no problem", async () => {
  assert.deepEqual(await problemsOf(await app({ "actions/.hidden.ts": "", "actions/.git/x.md": "" })), []);
});

test("RFC 20 rule 18: collections has to be empty, and nothing in it runs", async () => {
  const refused = [["app.unsupported_folder", "collections"]];
  const empty = await app({});
  mkdirSync(join(empty, "collections"));
  assert.deepEqual(await problemsOf(empty), []);
  assert.deepEqual(await problemsOf(await app({ "collections/rule.ts": marks("collections") })), refused);
  assert.deepEqual(await problemsOf(await app({ "collections/.gitkeep": "" })), refused);
  assert.deepEqual(await problemsOf(await app({ collections: "" })), refused);
  const linked = await app({});
  symlinkSync(await app({ "rule.ts": marks("collections") }), join(linked, "collections"));
  assert.deepEqual(await problemsOf(linked), refused);
  const broken = await app({});
  symlinkSync(join(broken, "nowhere"), join(broken, "collections"));
  assert.deepEqual(await problemsOf(broken), refused);
  assert.deepEqual(ran(), []);
});

test("RFC 20 rules 13 and 18: a folder that cannot be read is a problem, and not an empty one", async () => {
  for (const name of ["actions", "actions/sub", "access", "access/sub", "collections"]) {
    const folder = await app({ [`${name}/x.ts`]: good });
    chmodSync(join(folder, name), 0);
    try {
      assert.deepEqual(await problemsOf(folder), [["app.load_failed", name]]);
    } finally {
      chmodSync(join(folder, name), 0o755); // Otherwise it could not be deleted at the end.
    }
  }
});

test("RFC 20 rules 13, 16 and 18: a problem says what to do", async () => {
  const folder = await app({
    "collections/x.ts": "",
    "access/c.md": "",
    "actions/a.md": "",
    "actions/b.ts": "",
    "access/d.ts": "",
  });
  const prepared = await prepareApp(folder, {}, { outside: false });
  assert.deepEqual(prepared.ok ? [] : prepared.problems.map(({ message, fix }) => [message, fix]), [
    ["This version of the framework does not read collections, so nothing in it has an effect.", "take it out."],
    ["actions/a.md is no .ts, .js or .mjs file with code, so nobody loads it.", "move it out of actions."],
    ["access/c.md is no .ts, .js or .mjs file with code, so nobody loads it.", "move it out of access."],
    ["The file exports nothing.", "export an action, or move the file out of actions."],
    ["The file exports nothing.", "export a role, restriction or attribute, or move the file out of access."],
  ]);
});

test("S-057.4 with a mistake in the settings, no error of the app's own files shows its text", async () => {
  const text = { type: "string" };
  const folder = await app({
    "app.config.json": { app: "helpdesk", plugins: ["mail"], settings: { mail: { password: "env:MAIL_PASSWORD" } } },
    "node_modules/mail/package.json": { type: "module" },
    "node_modules/mail/plugin.manifest.json": {
      ...{ format: 1, key: "mail", module: "./index.js" },
      settings: { type: "object", properties: { host: text, password: { ...text, secret: true } }, required: ["host"] },
    },
    "node_modules/mail/index.js": 'export default { key: "mail" };',
    "actions/reply.ts": 'throw new Error("login with xyzzy failed");',
    "actions/send.ts": 'throw new Error("a", { cause: new Error("xyzzy") });',
    "actions/xyzzy.ts": 'import "./no-such-file-xyzzy.ts";',
  });
  const prepared = await prepareApp(await migrated(folder), { ...address, MAIL_PASSWORD: "xyzzy" });
  const problems = prepared.ok ? [] : prepared.problems;
  const leftOut = {
    ...{ code: "app.load_failed", plugins: [] },
    message: "The text of the error is left out, because the secrets of the app are not known.",
    fix: "correct the settings to see it. Then: if a package is missing, install it. Otherwise correct the file.",
  };
  assert.deepEqual(
    problems.map(({ code }) => code),
    ["settings.missing", ...Array(3).fill("app.load_failed")],
  );
  assert.deepEqual(
    problems.slice(1),
    ["actions/reply.ts", "actions/send.ts", "actions/xyzzy.ts"].map((file) => ({ ...leftOut, where: [file] })),
  );
});

test("a file of actions or hooks with access rules is one problem, and not one for each part of each rule", async () => {
  const rules = `export const agent = { kind: "role", name: "agent", written: { grants: [] } };
    export const urgent = { kind: "restriction", right: "ticket.read", written: {} };`;
  const folder = await app({ "actions/roles.ts": rules, "actions/reply.ts": good, "hooks/roles.ts": rules });
  const prepared = await prepareApp(folder, {}, { outside: false });
  const refused = (file: string, what: string) => ({
    ...{ code: "app.unexpected_file", plugins: [], where: [file] },
    message: `${file} exports a role, a restriction or an attribute, and no ${what}.`,
    fix: "move that to a file in access/.",
  });
  const both = [refused("actions/roles.ts", "action"), refused("hooks/roles.ts", "hook")];
  assert.deepEqual(prepared.ok ? [] : prepared.problems, both);
});
