// The hooks of the app in `hooks/`, and those of its plugins (RFC 23 rule 19).
import assert from "node:assert/strict";
import { symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { prepareApp } from "@unpublished/runtime";
import { appWith, example } from "../support/example-app.ts";

const esModule = { "package.json": { type: "module" } };
const hook = (id: string, more = "") =>
  `{ id: "${id}", on: "ticket.close", at: "inside", run: () => "${id}", ${more} }`;
/** The example app with the plugin mail, which has this code and these hooks in its manifest. */
const withMail = (code: string, hooks: unknown, files: Readonly<Record<string, unknown>> = {}) =>
  appWith({
    ...{ ...example, ...esModule },
    "app.config.json": { app: "helpdesk", plugins: ["@kite/mail"] },
    "node_modules/@kite/mail/package.json": { type: "module" },
    "node_modules/@kite/mail/plugin.manifest.json": { format: 1, key: "mail", module: "./index.js", hooks },
    "node_modules/@kite/mail/index.js": code,
    ...files,
  });
async function problemsOf(folder: string) {
  const prepared = await prepareApp(folder, {});
  return prepared.ok ? [] : prepared.problems.map(({ code, where }) => [code, ...where]);
}
const named = { id: "mail.ask", on: "ticket.close", at: "inside", writes: ["ticket"] };

test("RFC 23 rule 19: the hooks of the app and of its plugins are there, each with its owner and its place", async () => {
  const app = await withMail(
    `const hooks = [${hook("mail.ask", 'writes: ["ticket"]')}]; export default { key: "mail", hooks };`,
    [named],
    {
      "hooks/z.js": `export default ${hook("app.z")};`,
      "hooks/legal/a.ts": `export const one = ${hook("app.one")}; export const two = 5;`,
      "hooks/.hidden.ts": "throw new Error();",
      "actions/reply.ts":
        'export const a = { name: "ticket.reply", summary: "x", input: {}, output: {}, risk: "low", run() {} };',
    },
  );
  const prepared = await prepareApp(app, {});
  assert.ok(prepared.ok, JSON.stringify(prepared));
  const { hooks, run } = prepared.value;
  // A hook with a mistake is here too: only the runner refuses it, with all the others.
  assert.deepEqual(
    hooks.map(({ hook: given, ...rest }) => [rest, (given as { id?: string }).id]),
    [
      [{ owner: "app", place: "hooks/legal/a.ts" }, "app.one"],
      [{ owner: "app", place: "hooks/legal/a.ts" }, undefined],
      [{ owner: "app", place: "hooks/z.js" }, "app.z"],
      [{ owner: "mail", package: "@kite/mail" }, "mail.ask"],
    ],
  );
  assert.deepEqual([...run.keys()], ["ticket.reply"]);
});

test("RFC 23 rule 19: what nobody loads from hooks is named, as for actions", async () => {
  const app = await appWith({
    ...{ ...example, ...esModule },
    "actions/a.md": "",
    "hooks/README.md": "",
    "hooks/type.ts": "export type Only = string;",
  });
  symlinkSync(join(app, "hooks/type.ts"), join(app, "hooks/link.ts"));
  const prepared = await prepareApp(app, {});
  assert.deepEqual(prepared.ok ? [] : prepared.problems.map(({ code, where, fix }) => [code, ...where, fix]), [
    ["app.unexpected_file", "actions/a.md", "move it out of actions."],
    ["app.unexpected_file", "hooks/README.md", "move it out of hooks."],
    ["app.unexpected_file", "hooks/link.ts", "move it out of hooks."],
    ["app.load_failed", "hooks/type.ts", "export a hook, or move the file out of hooks."],
  ]);
  assert.deepEqual(await problemsOf(await appWith({ ...example, ...esModule, hooks: "" })), [
    ["app.unexpected_file", "hooks"],
  ]);
});

test("RFC 23 rule 19: a plugin that gives other hooks once it was compared is refused", async () => {
  const later = (change: string) => `const ask = ${hook("mail.ask", 'writes: ["ticket"]')};
    const hooks = [ask];
    export default { key: "mail", hooks };
    export const change = () => { ${change} };
    globalThis.changeHooks = change;`;
  for (const change of [
    "hooks.length = 0;",
    'ask.on = "ticket.wait";',
    'ask.writes.push("message");',
    `hooks.push(${hook("mail.more")});`,
  ]) {
    // The files of the app are loaded after the plugins were compared.
    const app = await withMail(later(change), [named], {
      "hooks/a.ts": `globalThis.changeHooks(); export const a = ${hook("app.a")};`,
    });
    const place = change.startsWith("hooks.push") ? "mail.more" : "mail.ask";
    assert.deepEqual(await problemsOf(app), [["plugin.manifest_mismatch", `@kite/mail: hooks["${place}"]`]], change);
  }
});
