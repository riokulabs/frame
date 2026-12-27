// The role `test.all`, which only the test kit asks for (RFC 33 rule 14).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { type PreparedApp, type PrepareOptions, prepareApp } from "@unpublished/runtime";
import { address, appWith, example, migrated, noServer, stopWhenItWaits } from "../support/example-app.ts";

const contracts = join(import.meta.dirname, "../../../contracts");
const imports = 'import { allow, defineRestriction, defineRole } from "@unpublished/contracts";\n';
const action = (name: string, more: string) =>
  `export const ${name} = { kind: "action", name: "ticket.${name}", summary: "x", input: {}, output: {}, run() {}, ${more} };`;

async function app(files: Readonly<Record<string, unknown>> = {}): Promise<string> {
  const folder = await appWith({ ...example, "package.json": { type: "module" }, ...files });
  mkdirSync(join(folder, "node_modules/@unpublished"), { recursive: true });
  symlinkSync(contracts, join(folder, "node_modules/@unpublished/contracts"));
  return folder;
}
async function prepared(folder: string, options?: PrepareOptions, environment = {}): Promise<PreparedApp> {
  const outcome = await prepareApp(await migrated(folder), { ...address, ...environment }, options);
  assert.ok(outcome.ok, JSON.stringify(outcome));
  return outcome.value;
}
const system = [{ kind: "system", roles: ["test.all"] } as const];
const member = [{ kind: "member", member: "0197f0c2-0000-7000-8000-0000000000a1", roles: ["test.all"] } as const];
const rightsOf = ({ actions, model }: PreparedApp) => [
  // One has no right: whoever has a token may replace it (RFC 39 rule 29).
  ...actions.catalog.flatMap(({ name, permissions }) => permissions.filter((right) => right === name)),
  ...[...model.collections, ...model.core].map(({ name }) => `${name}.read`),
];

test("RFC 33 rule 14: test.all may do every action and read every collection, with no condition", async () => {
  const value = await prepared(await app({ "actions/a.js": action("reply", 'risk: "low"') }), { testRole: true });
  const rights = rightsOf(value);
  for (const right of ["ticket.reply", "ticket.create", "ticket.close", "ticket.read", "core.member.read"]) {
    assert.ok(rights.includes(right), right);
  }
  for (const right of rights) {
    for (const asking of [system, member]) {
      const { never, sides, must } = value.ruleOf(asking, right);
      assert.deepEqual([never, must, sides.length, sides[0]?.parts.length], [false, [], 1, 1], right);
      assert.deepEqual(sides[0]?.parts[0]?.before, { and: [] }, right);
    }
  }
});

test("RFC 33 rule 14: a restriction holds for test.all, and other roles stay as they are", async () => {
  const files = {
    "access/a.js": `${imports} export const agent = defineRole("agent", { grants: [allow("ticket.read")] });
      export const named = defineRestriction("ticket.delete", {
        must: ({ record }) => record.name.isSet(), message: "It has no name" });`,
  };
  const value = await prepared(await app(files), { testRole: true });
  assert.deepEqual(
    value.ruleOf(system, "ticket.delete").must.map(({ message }) => message),
    ["It has no name"],
  );
  const agent = [{ kind: "system", roles: ["agent"] } as const];
  assert.deepEqual(
    rightsOf(value).filter((right) => !value.ruleOf(agent, right).never),
    ["ticket.read"],
  );
});

test("RFC 33 rule 14: a forbidden action stays forbidden, and the catalog is the same", async () => {
  const folder = await app({ "actions/a.js": action("purge", 'risk: "forbidden"') });
  const [kit, usual] = [await prepared(folder, { testRole: true }), await prepared(folder)];
  assert.equal(kit.actions.catalog.find(({ name }) => name === "ticket.purge")?.risk, "forbidden");
  assert.deepEqual(kit.actions.catalog, usual.actions.catalog);
});

test("(S) RFC 33 rule 14: a prepared app names the roles of its files, and never test.all", async () => {
  const code = `${imports} export const lead = defineRole("lead", { grants: [] });
    export const agent = defineRole("agent", { grants: [allow("ticket.read")] });
    export const named = defineRestriction("ticket.create", { must: ({ record }) => record.name.ne("x"), message: "x" });`;
  const [folder, none] = [await app({ "access/a.js": code }), await app()];
  assert.deepEqual((await prepared(folder, { testRole: true })).roles.toSorted(), ["agent", "lead"]);
  assert.deepEqual((await prepared(none, { testRole: true })).roles, []);
});

test("without the argument test.all is unknown, for whoever holds the name and whatever the environment says", async () => {
  const folder = await app();
  const environment = { testRole: "true", TEST_ROLE: "true", NODE_ENV: "test" };
  for (const value of [await prepared(folder), await prepared(folder, {}), await prepared(folder, {}, environment)]) {
    for (const right of rightsOf(value)) {
      assert.deepEqual([value.ruleOf(system, right).never, value.ruleOf(member, right).never], [true, true], right);
    }
  }
});

test("no file of an app can make test.all, ask for it or run an action as it, also not in a test", async () => {
  const files: readonly [string, unknown, string][] = [
    ["access/a.js", `${imports} export const all = defineRole("test.all", { grants: [] });`, "access.invalid_rule"],
    ["actions/a.js", action("reply", 'risk: "low", runsAs: "test.all"'), "action.wrong_owner"],
    ["app.config.json", { app: "helpdesk", plugins: [], testRole: true }, "app.invalid_config"],
  ];
  for (const [file, content, code] of files) {
    const folder = await app({ [file]: content });
    for (const options of [undefined, { testRole: true } as const]) {
      const outcome = await prepareApp(folder, {}, { ...options, outside: false });
      assert.deepEqual(outcome.ok ? [] : outcome.problems.map((problem) => problem.code), [code], file);
    }
  }
});

test("runApp never makes test.all, whatever it is given and whatever the environment says", async () => {
  // Nothing tells from outside which roles a running app has. So this watches whether the role is made.
  const script = `${stopWhenItWaits} const { set } = Map.prototype;
    Map.prototype.set = function (key, value) {
      if (key === "test.all") { console.log("made"); }
      return set.call(this, key, value);
    };
    const { prepareApp, runApp } = await import("@unpublished/runtime");
    const [, how, folder] = process.argv;
    await (how === "kit" ? prepareApp(folder, {}, { testRole: true, outside: false }) : runApp(folder, { testRole: true }, { testRole: true }));`;
  const files = {
    "app.config.json": { app: "helpdesk", plugins: ["survey"] },
    "node_modules/survey/package.json": { type: "module" },
    "node_modules/survey/plugin.manifest.json": { format: 1, framework: "~0.0.0", key: "survey", module: "./index.js" },
    // It would say so if it was started.
    "node_modules/survey/index.js":
      'export default { key: "survey", start() { console.log("started"); throw new Error("enough"); } };',
  };
  const folder = await migrated(await app(files));
  const env = { ...process.env, ...noServer, testRole: "true", TEST_ROLE: "true", NODE_ENV: "test" };
  const outputOf = (how: string) => {
    const { stdout, stderr } = spawnSync(
      process.execPath,
      ["--input-type=module", "--eval", script, how, folder, "--testRole"],
      {
        ...{ cwd: import.meta.dirname, encoding: "utf8", timeout: 10_000, env },
      },
    );
    return [stdout, ...stderr.split("\n", 1)];
  };
  assert.deepEqual(outputOf("kit"), ["made\n", ""]);
  // So it was prepared, and only then found no server.
  assert.deepEqual(outputOf("run"), ["", "waiting database.unavailable"]);
});
