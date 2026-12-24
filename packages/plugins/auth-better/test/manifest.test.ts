import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import plugin from "@unpublished/auth-better";

const read = (name: string) => JSON.parse(readFileSync(new URL(`../${name}`, import.meta.url), "utf8"));

test("RFC 45 rule 2: the plugin provides core.auth, and asks for nothing", () => {
  assert.deepEqual(read("plugin.manifest.json"), {
    format: 1,
    key: "auth-better",
    module: "./dist/index.js",
    provides: { "core.auth": "1.0.0" },
  });
  assert.deepEqual([plugin.key, plugin.provides], ["auth-better", { "core.auth": "1.0.0" }]);
  assert.deepEqual(Object.keys(plugin.services?.["core.auth"] ?? {}), ["signUp", "signIn", "hash"]);
});

test("RFC 45 rule 37: the version of the library is exact, and the manifest is in the package", () => {
  const { dependencies, files } = read("package.json");
  assert.equal(dependencies["better-auth"], "1.7.30");
  assert.deepEqual(files, ["dist", "plugin.manifest.json"]);
});
