import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const read = (file: string) => JSON.parse(readFileSync(join(root, file), "utf8"));
const { scope } = read("identity.json");

const names = [
  "access",
  "actions",
  "calls",
  "cli",
  "conditions",
  "contracts",
  "control-plane",
  "data",
  "database",
  "http",
  "jobs",
  "kernel",
  "mail",
  "routes",
  "runtime",
  "schema",
];

test("the core is these sixteen packages", () => {
  assert.deepEqual(
    readdirSync(join(root, "packages/core"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort(),
    names,
  );
});

const others = ["packages/public/app", "packages/public/sdk", "packages/public/testing"];
for (const folder of [...names.map((name) => `packages/core/${name}`), ...others]) {
  const name = basename(folder);
  test(`${name} is private, has the shared version and is an ES module with exports`, () => {
    const manifest = read(`${folder}/package.json`);
    assert.equal(manifest.private, true);
    assert.equal(manifest.version, read("package.json").version);
    assert.equal(manifest.type, "module");
    assert.deepEqual(manifest.exports, {
      ".": { types: "./dist/index.d.ts", default: "./dist/index.js" },
    });
  });

  test(`${name} can be imported by name, and only through its exports`, async () => {
    await import(`${scope}/${name}`);
    assert.ok(existsSync(join(root, `${folder}/dist/index.js`)));
    await assert.rejects(import(`${scope}/${name}/dist/index.js`), {
      code: "ERR_PACKAGE_PATH_NOT_EXPORTED",
    });
  });
}

test("the README and CI use the pnpm version of package.json", () => {
  const { packageManager } = read("package.json");
  for (const file of ["README.md", ".github/workflows/ci.yml"]) {
    const used = readFileSync(join(root, file), "utf8").match(/pnpm@[\d.]+\d/gu) ?? [];
    assert.deepEqual([...new Set(used)], [packageManager], file);
  }
});
