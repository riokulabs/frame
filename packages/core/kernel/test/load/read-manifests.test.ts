import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readManifests } from "../../src/load/read-manifests.ts";
import { newFolder, writeFiles } from "../support/plugin-folders.ts";

const manifest = '{ "format": 1, "key": "survey", "extra": [null] }';
const content = { format: 1, key: "survey", extra: [null] };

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
    await readManifests(app, { plugins: ["absent", "none", "text", "deep", "twice", "null", "@kite/good", "none"] }),
    new Map<string, unknown>([
      ["absent", { ok: false, reason: "package_not_found" }],
      ["none", { ok: false, reason: "no_manifest" }],
      ["text", { ok: false, reason: "not_json" }],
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
