// An action or a hook that is defined and that no file exports has no effect, and somebody believes that it is there.
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { prepareApp } from "@unpublished/runtime";
import { address, appWith, example, migrated } from "../support/example-app.ts";

const contracts = join(import.meta.dirname, "../../../contracts");
const imports = 'import { defineAction, defineHook } from "@unpublished/contracts";';
const hook = (id: string) => `defineHook("${id}", { on: "crm.deal.close", at: "inside", async run() {} })`;
const action = (name: string) =>
  `defineAction("${name}", { summary: "x", input: {}, output: {}, risk: "low", async run() { return {}; } })`;

async function problemsOf(files: Readonly<Record<string, string>>, environment = {}, more: object = {}) {
  const code = Object.entries(files).map(([file, text]) => [file, `${imports}\n${text}`]);
  const folder = await appWith({
    ...{ ...example, "package.json": { type: "module" } },
    ...{ ...Object.fromEntries(code), ...more },
  });
  mkdirSync(join(folder, "node_modules/@unpublished"), { recursive: true });
  symlinkSync(contracts, join(folder, "node_modules/@unpublished/contracts"));
  const outcome = await prepareApp(await migrated(folder), { ...address, ...environment });
  return outcome.ok ? [] : outcome.problems;
}
const lost = (file: string, kind: "action" | "hook", name?: string) => ({
  ...(kind === "hook"
    ? { code: "action.invalid_hook" }
    : { code: "action.invalid_definition", actions: name === undefined ? [] : [name] }),
  message: `This file defines the ${kind}${name === undefined ? "" : ` "${name}"`}, and no file in ${kind}s/ exports it.`,
  where: [file],
  fix: `export it from a file in ${kind}s/, or take it out. What several of them share is a plain object or a function, and no finished definition.`,
});

test("RFC 20 rule 15: what a file defines and nobody exports is named, beside the other mistakes", async () => {
  const files = {
    "actions/a.ts": `export const reply = ${action("ticket.reply")}; const late = ${action("ticket.late")};`,
    "actions/b.ts": "export const wrong = 1;",
    "hooks/a.ts": `export const ask = ${hook("app.ask")}; const guard = ${hook("app.guard")};
      defineHook(undefined as never, 5 as never);`,
  };
  const [first, ...others] = await problemsOf(files);
  assert.deepEqual(first?.where, ["actions/b.ts: actions[1]"]);
  assert.deepEqual(others, [
    lost("actions/a.ts", "action", "ticket.late"),
    lost("hooks/a.ts", "hook", "app.guard"),
    lost("hooks/a.ts", "hook"),
  ]);
});

test("RFC 20 rule 15: a definition that only serves as a template is refused, and a plain object is not", async () => {
  const use = `export const a = defineHook("app.a", { ...base, on: "crm.deal.open" });`;
  assert.deepEqual(await problemsOf({ "hooks/a.ts": `const base = ${hook("app.base")}; ${use}` }), [
    lost("hooks/a.ts", "hook", "app.base"),
  ]);
  const plain = 'const base = { at: "inside" as const, async run() {} };';
  assert.deepEqual(await problemsOf({ "hooks/a.ts": `${plain} ${use}` }), []);
});

test("RFC 20 rule 15: a shared file counts too, and what any file exports is not lost", async () => {
  const shared = `export const ask = ${hook("app.ask")}; export const guard = ${hook("app.guard")};`;
  assert.deepEqual(await problemsOf({ "shared.ts": shared, "hooks/a.ts": 'export { ask } from "../shared.ts";' }), [
    lost("hooks/a.ts", "hook", "app.guard"),
  ]);
  // Loaded first by a file in actions/, and exported by the one in hooks/.
  const reply = `import "../hooks/b.ts"; export const reply = ${action("ticket.reply")};`;
  assert.deepEqual(await problemsOf({ "actions/a.ts": reply, "hooks/b.ts": `export const b = ${hook("app.b")};` }), []);
  // The same one from two files stands there twice, and is not lost.
  const twice = { "hooks/a.ts": `export const a = ${hook("app.a")};`, "hooks/b.ts": 'export { a } from "./a.ts";' };
  assert.deepEqual(
    (await problemsOf(twice)).filter(({ message }) => message.includes("exports it")),
    [],
  );
});

test("RFC 20 rule 15: a hook in actions/ and an action in hooks/ are named as what they are, and not as lost", async () => {
  const problems = await problemsOf({
    "actions/a.ts": `export const ask = ${hook("app.ask")};`,
    "hooks/a.ts": `export const reply = ${action("ticket.reply")};`,
  });
  assert.ok(problems.length > 0);
  assert.deepEqual(
    problems.filter(({ message }) => message.includes("exports it")),
    [],
  );
});

test("S-057.4 the name of a lost hook is not shown if it holds a secret", async () => {
  const more = {
    "app.config.json": { app: "helpdesk", plugins: ["mail"], settings: { mail: { password: "env:MAIL_PASSWORD" } } },
    "node_modules/mail/package.json": { type: "module" },
    "node_modules/mail/plugin.manifest.json": {
      ...{ format: 1, key: "mail", module: "./index.js" },
      settings: { type: "object", properties: { password: { type: "string", secret: true } } },
    },
    "node_modules/mail/index.js": 'export default { key: "mail" };',
  };
  const files = { "hooks/a.ts": `export const ask = ${hook("app.ask")}; ${hook("app.xyzzy")};` };
  assert.deepEqual(await problemsOf(files, { MAIL_PASSWORD: "xyzzy" }, more), [lost("hooks/a.ts", "hook")]);
});

test("RFC 20 rule 1: with a lost definition the access rules are not read", async () => {
  const files = { "actions/a.ts": `export const reply = ${action("ticket.reply")}; ${action("ticket.late")};` };
  const needsYes = {
    "app.config.json": { app: "helpdesk", plugins: ["mail"] },
    "node_modules/mail/package.json": { type: "module" },
    "node_modules/mail/plugin.manifest.json": {
      ...{ format: 1, key: "mail", module: "./index.js" },
      runsAs: { role: "mail.system", grants: ["ticket.read"] },
    },
    "node_modules/mail/index.js": 'export default { key: "mail" };',
  };
  assert.deepEqual(await problemsOf(files, {}, needsYes), [lost("actions/a.ts", "action", "ticket.late")]);
});
