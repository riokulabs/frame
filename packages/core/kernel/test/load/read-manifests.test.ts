import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, symlinkSync, truncateSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { lockApp } from "@unpublished/kernel";
import { readManifests } from "../../src/load/read-manifests.ts";
import { makePipe, newFolder, writeFiles } from "../support/plugin-folders.ts";
import { noPipes } from "../support/settings-app.ts";

const manifest = '{ "format": 1, "key": "survey", "module": "./index.js", "extra": [null] }';
const content = { format: 1, key: "survey", module: "./index.js", extra: [null] };

/** An app with these files in its `node_modules`. */
function appWith(files: Record<string, string>): { app: string; modules: string } {
  const app = newFolder("app");
  const modules = join(app, "node_modules");
  writeFiles(modules, files);
  return { app, modules };
}

test("S-001.1 reads a manifest without running the package, whatever its exports list", async () => {
  const mark = join(newFolder(), "ran");
  const { app, modules } = appWith({
    "survey/package.json": '{ "type": "module", "exports": { ".": "./index.js" } }',
    "survey/plugin.manifest.json": manifest,
    "survey/index.js": `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(mark)}, "");`,
  });
  assert.deepEqual(
    await readManifests(app, { plugins: ["survey"] }),
    new Map([["survey", { ok: true, content, folder: join(modules, "survey") }]]),
  );
  assert.equal(existsSync(mark), false);
  execFileSync(process.execPath, [join(modules, "survey/index.js")]);
  assert.equal(existsSync(mark), true); // So the package would have been seen running.
});

test("S-001.1 says why there is no manifest, and still reads the others", async () => {
  const { app, modules } = appWith({
    "none/package.json": "{}",
    "text/package.json": "{}",
    "text/plugin.manifest.json": "{ format: 1 }",
    "comment/package.json": "{}",
    "comment/plugin.manifest.json": '{\n  "format": 1 // a\n}',
    "deep/package.json": "{}",
    "deep/plugin.manifest.json": "[".repeat(21) + "]".repeat(21),
    "twice/package.json": "{}",
    "twice/plugin.manifest.json": '{ "requires": { "a.b": "1", "a.b": "1" } }',
    "null/package.json": "{}",
    "null/plugin.manifest.json": "null",
    "@kite/good/package.json": "{}",
    "@kite/good/plugin.manifest.json": manifest,
  });
  assert.deepEqual(
    await readManifests(app, {
      plugins: ["absent", "none", "text", "comment", "deep", "twice", "null", "@kite/good", "none"],
    }),
    new Map<string, unknown>([
      ["absent", { ok: false, reason: "package_not_found" }],
      ["none", { ok: false, reason: "no_manifest" }],
      ["text", { ok: false, reason: "not_json" }],
      ["comment", { ok: false, reason: "not_json", mistake: { what: "comment", line: 2, column: 15 } }],
      ["deep", { ok: false, reason: "not_json" }],
      ["twice", { ok: false, reason: "name_twice" }],
      ["null", { ok: true, content: null, folder: join(modules, "null") }],
      ["@kite/good", { ok: true, content, folder: join(modules, "@kite/good") }],
    ]),
  );
});

test("S-001.1 does not look for a name that is no package name", async () => {
  const { app, modules } = appWith({
    "one/package.json": "{}",
    "one/plugin.manifest.json": manifest,
    "../package.json": "{}",
    "../plugin.manifest.json": manifest,
    "../../side/package.json": "{}",
    "../../side/plugin.manifest.json": manifest,
  });
  const missing = { ok: false, reason: "package_not_found" };
  assert.deepEqual(
    await readManifests(app, { plugins: ["../side", ".", "one/deep/x", "node:fs", "fs", "one"] }),
    new Map<string, unknown>([
      ["../side", missing],
      [".", missing],
      ["one/deep/x", missing],
      ["node:fs", missing],
      ["fs", missing],
      ["one", { ok: true, content, folder: join(modules, "one") }],
    ]),
  );
});

const noManifest = { ok: false, reason: "no_manifest" };

test("S-001.1 only an ordinary file of at most 1 MiB is a manifest", { skip: noPipes, timeout: 30_000 }, async () => {
  const largest = manifest.padEnd(1024 * 1024);
  const { app, modules } = appWith({
    "largest/package.json": "{}",
    "largest/plugin.manifest.json": largest,
    "larger/package.json": "{}",
    "larger/plugin.manifest.json": `${largest} `,
    "huge/package.json": "{}",
    "huge/plugin.manifest.json": manifest,
    "folder/package.json": "{}",
    "endless/package.json": "{}",
  });
  truncateSync(join(modules, "huge/plugin.manifest.json"), 2 ** 40); // It only says that it is so large.
  mkdirSync(join(modules, "folder/plugin.manifest.json"));
  makePipe(join(modules, "endless/plugin.manifest.json"));
  assert.deepEqual(
    await readManifests(app, { plugins: ["largest", "larger", "huge", "folder", "endless"] }),
    new Map<string, unknown>([
      ["largest", { ok: true, content, folder: join(modules, "largest") }],
      ["larger", noManifest],
      ["huge", noManifest],
      ["folder", noManifest],
      ["endless", noManifest],
    ]),
  );
});

test("S-001.1 a manifest that is a link is not read, and a package folder that is one is", {
  skip: noPipes,
}, async () => {
  const { app, modules } = appWith({ "../private.json": manifest, "linked/package.json": "{}" });
  const store = newFolder("store/survey");
  writeFiles(store, { "package.json": "{}", "plugin.manifest.json": manifest });
  symlinkSync(join(app, "private.json"), join(modules, "linked/plugin.manifest.json"));
  symlinkSync(store, join(modules, "survey"));
  assert.deepEqual(
    await readManifests(app, { plugins: ["linked", "survey"] }),
    new Map<string, unknown>([
      ["linked", noManifest],
      ["survey", { ok: true, content, folder: join(modules, "survey") }],
    ]),
  );
  writeFiles(app, { "app.config.json": '{ "app": "a", "plugins": ["linked"] }' });
  const outcome = await lockApp(app);
  assert.deepEqual(outcome.ok ? [] : outcome.problems.map(({ code, message }) => [code, message]), [
    ["plugin.invalid_manifest", "linked has no plugin.manifest.json that can be read."],
  ]);
  assert.deepEqual(readdirSync(app).sort(), ["app.config.json", "node_modules", "private.json"]);
});
