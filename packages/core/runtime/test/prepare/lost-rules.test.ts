// A rule that is made and that no file in `access/` exports has no effect, and somebody believes that it holds.
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { prepareApp } from "@unpublished/runtime";
import { address, appWith, example, migrated } from "../support/example-app.ts";

const contracts = join(import.meta.dirname, "../../../contracts");
const imports = 'import { allow, defineAttribute, defineRestriction, defineRole } from "@unpublished/contracts";';
const noDelete = `defineRestriction("ticket.delete", { must: ({ record }) => record.name.isSet(), message: "No" })`;
const agent = 'defineRole("agent", { grants: [allow("ticket.read")] })';

/** The problems of an app with these files. Each file can make rules. */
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
const lost = (file: string, what: string) => ({
  code: "access.invalid_rule",
  message: `This file makes the ${what}, and no file in access/ exports it.`,
  where: [file],
  fix: "export it from a file in access/, or take it out. A file that others share exports functions that make them.",
});

test("RFC 22 rule 1: what a file in access/ makes and nobody exports is named, beside the other mistakes", async () => {
  const files = {
    "access/a.ts": `export const agent = ${agent}; const urgent = ${noDelete};`,
    "access/b.ts": `export const wrong = 1; ${noDelete}; defineRole("lead", { grants: [] });
      defineAttribute("teams", { from: "ticket", where: ({ record }) => record.name.isSet() });`,
  };
  const [first, ...others] = await problemsOf(files);
  assert.deepEqual(first?.where, ["access/b.ts: wrong"]);
  const restriction = 'restriction "ticket.delete"';
  assert.deepEqual(others, [
    lost("access/a.ts", restriction),
    lost("access/b.ts", restriction),
    lost("access/b.ts", 'role "lead"'),
    lost("access/b.ts", 'attribute "teams"'),
  ]);
});

test("RFC 22 rule 1: it counts for a shared file too, unless that exports functions", async () => {
  const shared = `export const agent = ${agent}; export const urgent = ${noDelete};`;
  const some = 'export { agent } from "../shared.ts";';
  assert.deepEqual(await problemsOf({ "shared.ts": shared, "access/a.ts": some }), [
    lost("access/a.ts", 'restriction "ticket.delete"'),
  ]);
  const functions = `export const agent = () => ${agent}; export const urgent = () => ${noDelete};`;
  const calling = 'import { agent } from "../shared.ts"; export const own = agent();';
  assert.deepEqual(await problemsOf({ "shared.ts": functions, "access/a.ts": calling }), []);
  // One that another file of access/ exports is not lost, whichever of them is loaded first.
  const other = 'import { agent } from "./b.ts"; export const lead = defineRole("lead", agent.written);';
  assert.deepEqual(await problemsOf({ "access/a.ts": other, "access/b.ts": `export const agent = ${agent};` }), []);
});

test("RFC 22 rule 1: it is found too if a file in actions/ loaded that file first", async () => {
  const action = `import "../access/a.ts";
    export const reply = { name: "ticket.reply", summary: "x", input: {}, output: {}, risk: "low", run() {} };`;
  assert.deepEqual(
    await problemsOf({ "actions/a.ts": action, "access/a.ts": `export const agent = ${agent}; ${noDelete};` }),
    [lost("actions/a.ts", 'restriction "ticket.delete"')],
  );
});

test("RFC 22 rule 1: it is found too if a file in hooks/ loaded that file first", async () => {
  const hook = `import "../access/a.ts";
    export const check = { id: "app.check", on: "crm.deal.close", at: "before", run() {} };`;
  assert.deepEqual(
    await problemsOf({ "hooks/a.ts": hook, "access/a.ts": `export const agent = ${agent}; ${noDelete};` }),
    [lost("hooks/a.ts", 'restriction "ticket.delete"')],
  );
});

test("S-057.4 the name of a lost rule is not shown if it holds a secret", async () => {
  const more = {
    "app.config.json": { app: "helpdesk", plugins: ["mail"], settings: { mail: { password: "env:MAIL_PASSWORD" } } },
    "node_modules/mail/package.json": { type: "module" },
    "node_modules/mail/plugin.manifest.json": {
      ...{ format: 1, key: "mail", module: "./index.js" },
      settings: { type: "object", properties: { password: { type: "string", secret: true } } },
    },
    "node_modules/mail/index.js": 'export default { key: "mail" };',
  };
  const files = { "access/a.ts": `export const agent = ${agent}; defineRole("xyzzy", { grants: [] });` };
  assert.deepEqual(await problemsOf(files, { MAIL_PASSWORD: "xyzzy" }, more), [lost("access/a.ts", "role")]);
});
