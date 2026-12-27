// An action or a hook that is defined and that no file exports has no effect, and somebody believes that it is there.
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { prepareApp } from "@unpublished/runtime";
import { address, appWith, example, migrated } from "../support/example-app.ts";

const contracts = join(import.meta.dirname, "../../../contracts");
const imports =
  'import { allow, defineAction, defineAttribute, defineHook, defineRestriction, defineRole } from "@unpublished/contracts";';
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
const lost = (file: string, kind: string, name?: string) => ({
  ...(kind === "action"
    ? { code: "action.invalid_definition", actions: name === undefined ? [] : [name] }
    : { code: kind === "hook" ? "action.invalid_hook" : "access.invalid_rule" }),
  message: `This file defines the ${kind}${name === undefined ? "" : ` "${name}"`}, and no file exports it, so it would have no effect.`,
  where: [file],
  fix: "export it from a file in actions/, hooks/, jobs/, access/, routes/, services/ or features/, or take it out. What several of them share is a plain object or a function, and no finished definition.",
});

test("RFC 20 rule 15: what a file defines and nobody exports is named, beside the other mistakes", async () => {
  const files = {
    "actions/a.ts": `export const reply = ${action("ticket.reply")}; const late = ${action("ticket.late")};`,
    "actions/b.ts": "export const wrong = 1;",
    "hooks/a.ts": `export const ask = ${hook("app.ask")}; const guard = ${hook("app.guard")};
      defineHook(undefined as never, 5 as never);`,
  };
  const [first, ...others] = await problemsOf(files);
  assert.deepEqual(first?.where, ["actions/b.ts"]);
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
  // The same one from two files is there once, and is not lost.
  const twice = { "hooks/a.ts": `export const a = ${hook("app.a")};`, "hooks/b.ts": 'export { a } from "./a.ts";' };
  assert.deepEqual(await problemsOf(twice), []);
});

test("(S) a rule that no file exports stops the start, whichever file loads it first, beside the mistakes of others", async () => {
  const files = {
    "actions/a.ts": `import "../access/a.ts"; export const reply = ${action("ticket.reply")};`,
    "access/a.ts": `export const wrong = defineRole("agent", { grants: [allow("nothing.read")] });
      defineRestriction("ticket.delete", { must: ({ record }) => record.name.isSet(), message: "No" });
      defineRole("lead", { grants: [] });
      defineAttribute("teams", { from: "ticket", where: ({ record }) => record.name.isSet() });`,
  };
  const [first, second, third, ...others] = await problemsOf(files);
  assert.deepEqual(
    [first, second, third],
    [
      lost("actions/a.ts", "restriction", "ticket.delete"),
      lost("actions/a.ts", "role", "lead"),
      lost("actions/a.ts", "attribute", "teams"),
    ],
  );
  assert.deepEqual(
    others.map(({ where }) => where),
    [["access/a.ts: wrong: grants[0].right"]],
  );
});

test("S-057.4 the name of a lost hook is not shown if it holds a secret", async () => {
  const more = {
    "app.config.json": { app: "helpdesk", plugins: ["mail"], settings: { mail: { password: "env:MAIL_PASSWORD" } } },
    "node_modules/mail/package.json": { type: "module" },
    "node_modules/mail/plugin.manifest.json": {
      ...{ format: 1, framework: "~0.0.0", key: "mail", module: "./index.js" },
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
      ...{ format: 1, framework: "~0.0.0", key: "mail", module: "./index.js" },
      runsAs: { role: "mail.system", grants: ["ticket.read"] },
    },
    "node_modules/mail/index.js": 'export default { key: "mail" };',
  };
  assert.deepEqual(await problemsOf(files, {}, needsYes), [lost("actions/a.ts", "action", "ticket.late")]);
});
