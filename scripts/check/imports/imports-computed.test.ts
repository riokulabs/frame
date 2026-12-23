import assert from "node:assert/strict";
import { test } from "node:test";
import { checkOutsidePackages } from "../outside-packages/outside-packages.ts";
import { checkImports, computedImports } from "./imports.ts";
import { corePackages, manifest, tsconfig } from "./imports-example.ts";

const example = {
  ...corePackages({
    contracts: [],
    conditions: ["contracts"],
    schema: ["contracts", "conditions"],
    kernel: ["contracts"],
  }),
  "packages/plugins/csat/package.json": manifest(),
  "packages/plugins/csat/tsconfig.json": tsconfig([]),
};
const problems = (file: string, code: string) =>
  checkImports({ ...example, [file]: code }, "@kite").problems.map((problem) => problem.split(". ")[0]);

const loader = "packages/core/kernel/src/load/load-plugins.ts";
const computed = "await import(name);";

test("the one file that loads plugins may import a name that is known only while the code runs", () => {
  assert.deepEqual(problems(loader, computed), []);
  assert.deepEqual(computedImports, [loader]);
});

for (const file of [
  "packages/core/kernel/src/load/load.ts",
  "packages/core/kernel/src/load/load-plugins.mts",
  "packages/core/kernel/test/load/load-plugins.test.ts",
  "packages/core/schema/src/load/load-plugins.ts",
  "packages/plugins/csat/src/load/load-plugins.ts",
]) {
  test(`${file} may not`, () => {
    assert.deepEqual(problems(file, computed), [
      `${file}:1: this check cannot follow this import() (plain import rule)`,
    ]);
  });
}

for (const [code, problem] of [
  [
    'import { createRequire } from "node:module";',
    'createRequire from "node:module" can load any package (module loader rule)',
  ],
  [
    'process.getBuiltinModule("module");',
    'getBuiltinModule from "node:process" can load any package (module loader rule)',
  ],
  ['await import("@kite/schema");', "kernel may not import schema (import rule)"],
  ['import { a } from "@kite/schema";', "kernel may not import schema (import rule)"],
] as const) {
  test(`the file that loads plugins keeps every other rule: ${code}`, () => {
    assert.deepEqual(problems(loader, code), [`${loader}:1: ${problem}`]);
  });
}

test("the file that loads plugins may not use an outside package that kernel does not list", () => {
  const files = {
    "package.json": manifest({ devDependencies: { semver: "7.7.1" } }),
    "packages/core/kernel/package.json": manifest(),
    "packages/core/kernel/dist/index.d.ts": "export {};",
    [loader]: 'import { satisfies } from "semver";',
  };
  assert.deepEqual(
    checkOutsidePackages(files, "@kite").problems.map((problem) => problem.split(". ")[0]),
    [`${loader}:1: packages/core/kernel does not list "semver" where this import needs it (outside package rule)`],
  );
});
