import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (name: string) => JSON.parse(readFileSync(new URL(`../${name}`, import.meta.url), "utf8"));
const manifest = read("plugin.manifest.json");

test("RFC 37 rule 6: the only setting is off, a list of texts that is empty by default and stands only in the configuration", () => {
  assert.equal(manifest.key, "rest");
  const { description, ...off } = manifest.settings.properties.off;
  assert.deepEqual(off, { type: "array", items: { type: "string" }, default: [], onlyInConfig: true });
  assert.equal(typeof description, "string");
  assert.deepEqual(Object.keys(manifest.settings.properties), ["off"]);
});

test("RFC 9 rules 22 and 24: the manifest is in the package, and leads to the code that the package gives", () => {
  const { exports, files } = read("package.json");
  assert.equal(manifest.module, exports["."].default);
  assert.deepEqual(files, ["dist", "plugin.manifest.json"]);
});

test("RFC 37 rule 1: the plugin answers at /api/v1, and has the function for it", async () => {
  assert.deepEqual(manifest.answers, ["/api/v1"]);
  const { default: rest } = await import("../src/index.ts");
  assert.deepEqual([rest.key, typeof rest.answer], [manifest.key, "function"]);
});
