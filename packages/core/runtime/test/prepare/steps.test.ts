import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { prepareApp } from "@unpublished/runtime";
import { appWith, example } from "../support/example-app.ts";

const esModule = { "package.json": { type: "module" } };
const plugin = (code: string) => ({
  "app.config.json": { app: "helpdesk", plugins: ["mail"] },
  "node_modules/mail/package.json": { type: "module" },
  "node_modules/mail/plugin.manifest.json": { format: 1, key: "mail", module: "./index.js" },
  "node_modules/mail/index.js": code,
});
const marks = 'import { writeFileSync } from "node:fs"; writeFileSync(new URL("ran", import.meta.url), "");';

test("RFC 20 rule 3: a mistake in each of three steps gives all three, in the order of the steps", async () => {
  const app = await appWith({
    ...{ ...example, ...esModule, ...plugin("export default 7;") },
    "actions/reply.ts": "export {};",
    "schema/ticket.json": "[]",
  });
  assert.deepEqual(await prepareApp(app, {}), {
    ok: false,
    problems: [
      {
        code: "schema.invalid_value",
        message: "The file holds a list. It has to hold an object.",
        where: [{ file: "schema/ticket.json" }],
        fix: 'write { "format": 1, ... }.',
      },
      {
        ...{ code: "plugin.load_failed", plugins: ["mail"] },
        message: "The code has no plugin as its default export, or one that is no plain object.",
        where: ["mail: ./index.js"],
        fix: "the plugin's author has to export it: export default { key: ... }. Its services, if any, are a plain object too.",
      },
      {
        ...{ code: "app.load_failed", plugins: [] },
        message: "The file exports nothing.",
        where: ["actions/reply.ts"],
        fix: "export an action, or move the file out of actions.",
      },
    ],
    notRun: ["actions", "access"],
  });
});

test("RFC 20 rule 2: with a wrong configuration no code runs, and the step code counts as not run", async () => {
  const app = await appWith({
    ...{ ...example, ...esModule, ...plugin(`${marks} export default { key: "mail" };`) },
    "app.config.json": { app: "helpdesk", plugins: ["mail"], unknown: true },
    "actions/reply.js": marks,
  });
  const prepared = await prepareApp(app, {});
  assert.deepEqual(prepared.ok ? [] : [prepared.problems.map(({ code }) => code), prepared.notRun], [
    ["app.invalid_config"],
    ["schema", "plugins", "code", "actions", "access"],
  ]);
  assert.deepEqual(
    ["actions/ran", "node_modules/mail/ran"].map((file) => existsSync(join(app, file))),
    [false, false],
  );
});

test("RFC 20 rule 52: prepareApp and readModel write no file and print nothing", async () => {
  const app = await appWith({
    ...{ ...example, ...esModule, ...plugin('export default { key: "mail" };') },
    "actions/reply.js":
      'export const a = { name: "ticket.reply", summary: "x", input: {}, output: {}, risk: "low", run() {} };',
  });
  const list = () =>
    ["", ...readdirSync(app, { recursive: true, encoding: "utf8" }).sort()].map((path) => {
      const { mode, size, mtimeMs } = lstatSync(join(app, path));
      return { path, mode, size, mtimeMs };
    });
  const folders = list().filter(({ path }) => lstatSync(join(app, path)).isDirectory());
  for (const { path } of folders) {
    chmodSync(join(app, path), 0o555);
  }
  try {
    const before = list();
    const script = `import { prepareApp, readModel } from "@unpublished/runtime";
      const outcomes = [await readModel(process.argv[1]), await prepareApp(process.argv[1], {})];
      process.exitCode = outcomes.every(({ ok }) => ok) ? 0 : 1;`;
    const { status, stdout, stderr } = spawnSync(process.execPath, ["--input-type=module", "--eval", script, app], {
      ...{ cwd: import.meta.dirname, encoding: "utf8", timeout: 10_000 },
    });
    assert.deepEqual([status, stdout, stderr], [0, "", ""]);
    assert.deepEqual(list(), before);
  } finally {
    for (const { path } of folders) {
      chmodSync(join(app, path), 0o755); // Otherwise it could not be deleted at the end.
    }
  }
});
