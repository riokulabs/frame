// The actions that a plugin names in its manifest and those in its code (RFC 20 rules 19 to 22).
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { LoadProblem } from "@unpublished/contracts";
import { loadApp } from "@unpublished/kernel";
import { checkKeys } from "../../src/load/check-keys.ts";
import { comparePlugin } from "../../src/load/compare-plugin.ts";
import { contributionsOf } from "../../src/load/contributions.ts";
import { loadPlugins } from "../../src/load/load-plugins.ts";
import { newFolder, plugin, writeFiles } from "../support/plugin-folders.ts";

const compare = (inCode: unknown, inManifest?: unknown) =>
  comparePlugin(
    {
      name: "mail",
      code: { key: "mail", contributes: inCode },
      brought: contributionsOf("mail", { contributes: inCode }),
      manifest: { format: 1, key: "mail", module: "./index.js", actions: inManifest },
    },
    () => false,
  );
const named = (...names: unknown[]) => names.map((name) => ({ kind: "action", name }));
const mismatch = (name: string, message: string, what: string): LoadProblem => ({
  code: "plugin.manifest_mismatch",
  plugins: ["mail"],
  message,
  where: [`mail: actions["${name}"]`],
  fix: `if the plugin is yours, ${what}. Otherwise tell its author.`,
});
const onlyInCode = (name: string) =>
  mismatch(
    name,
    `The code of mail has the action ${name}, and its manifest does not name it.`,
    `add "${name}" to "actions" in plugin.manifest.json, or take it out of its code`,
  );
const onlyInManifest = (name: string) =>
  mismatch(
    name,
    `The manifest of mail names the action ${name}, and its code does not have it.`,
    `take "${name}" out of "actions" in plugin.manifest.json, or add the action to its code`,
  );

test("RFC 20 rule 21: the manifest and the code name the same actions, in any order", () => {
  const cases: [inCode: unknown, inManifest: unknown, expected: LoadProblem[]][] = [
    [named("mail.send", "mail.count"), ["mail.count", "mail.send"], []],
    [undefined, [], []],
    [[], undefined, []],
    [named("mail.send"), undefined, [onlyInCode("mail.send")]],
    [undefined, ["mail.send"], [onlyInManifest("mail.send")]],
    [named("c.a", "a.a", "d.a"), ["d.a", "b.a"], [onlyInCode("a.a"), onlyInManifest("b.a"), onlyInCode("c.a")]],
    // Two with one name are a mistake of the catalog.
    [named("mail.send", "mail.send"), ["mail.send"], []],
  ];
  for (const [inCode, inManifest, expected] of cases) {
    assert.deepEqual(compare(inCode, inManifest), expected);
  }
});

test("RFC 20 rule 22: a definition without a readable name is no mismatch, and what nobody made is refused", () => {
  let runs = 0;
  const get = () => {
    runs += 1;
    return "mail.send";
  };
  const closed = Proxy.revocable({}, {});
  closed.revoke();
  const byGetter = Object.defineProperty({ kind: "action" }, "name", { enumerable: true, get });
  assert.deepEqual(compare([...named(5, undefined), byGetter]), []);
  const nobodyMade = [{ name: "mail.send" }, null, 7, () => {}, Object.create({ kind: "action" }), closed.proxy];
  assert.equal(compare(nobodyMade).length, nobodyMade.length);
  assert.equal(compare(Object.defineProperty([], 0, { enumerable: true, get: () => ({ name: get() }) })).length, 1);
  assert.equal(runs, 0);
});

test("RFC 20 rule 20: actions in the manifest are a list of names, none twice", () => {
  const check = (actions: unknown) =>
    checkKeys([{ name: "mail", manifest: { format: 1, key: "mail", module: "./index.js", actions } }]);
  const refused = (place: string, message: string): LoadProblem => ({
    code: "plugin.invalid_manifest",
    plugins: ["mail"],
    message: `The manifest of mail ${message}`,
    where: [`mail: ${place}`],
    fix: 'tell the author of mail: "actions" is a list with the name of each action, none twice.',
  });
  assert.deepEqual(check(undefined), []);
  assert.deepEqual(check([]), []);
  assert.deepEqual(check(["mail.send", "mail.count"]), []);
  for (const [value, shown] of [
    [null, "null"],
    ["mail.send", '"mail.send"'],
    [{ "mail.send": true }, '{"mail.send":true}'],
  ]) {
    assert.deepEqual(check(value), [refused("actions", `has the actions ${shown}, which are no list.`)]);
  }
  assert.deepEqual(check(["a.b", 5, "a.b", "a.b"]), [
    refused("actions[1]", "has the action 5, which is no name."),
    refused("actions[2]", "names the action a.b more than once."),
    refused("actions[3]", "names the action a.b more than once."),
  ]);
});

test("RFC 20 rule 20: a wrong list in the manifest is refused before any code runs", async () => {
  const app = newFolder("app");
  const folder = join(app, "node_modules/mail");
  writeFiles(app, { "app.config.json": '{ "app": "helpdesk", "plugins": ["mail"] }' });
  writeFiles(folder, {
    "package.json": '{ "type": "module" }',
    "plugin.manifest.json": '{ "format": 1, "key": "mail", "module": "./index.js", "actions": [5] }',
    "index.js": `import { writeFileSync } from "node:fs";
      writeFileSync(new URL("ran", import.meta.url), "");
      export default { key: "mail" };`,
  });
  const result = await loadApp(app);
  assert.deepEqual(result.ok ? [] : result.problems.map(({ code }) => code), ["plugin.invalid_manifest"]);
  assert.equal(existsSync(join(folder, "ran")), false);
});

test("what a plugin contributes is a list, or the plugin is not loaded", async () => {
  for (const given of ["null", "{}", '"mail.send"']) {
    assert.deepEqual(
      await loadPlugins([plugin(`export default { key: "survey", contributes: ${given} };`)], () => false),
      {
        ok: false,
        problems: [
          {
            code: "plugin.load_failed",
            plugins: ["survey"],
            message: '"contributes" in the code is no list.',
            where: ["survey: ./index.js"],
            fix: "the plugin's author has to write it as a list of definitions, or leave it out.",
          },
        ],
      },
    );
  }
  const { ok } = await loadPlugins([plugin('export default { key: "survey", contributes: [] };')], () => false);
  assert.equal(ok, true);
});
