import assert from "node:assert/strict";
import { test } from "node:test";
import { checkImports } from "./imports.ts";
import { corePackages, manifest, tsconfig } from "./imports-example.ts";

const problems = (changes: Record<string, string>) =>
  checkImports(
    { ...corePackages({ contracts: [], kernel: ["contracts"], http: ["contracts", "kernel"] }), ...changes },
    "@kite",
  ).problems;

function onlyProblem(changes: Record<string, string>): string {
  const found = problems(changes);
  assert.equal(found.length, 1, found.join("\n"));
  return found[0] ?? "";
}

for (const code of [
  'import { createRequire as r } from "node:module";',
  'import { createRequire, isBuiltin } from "node:module";',
  'import * as m from "node:module";',
  'import m from "module";',
  'import { Module } from "node:module";',
  'export { createRequire } from "node:module";',
  'export * from "node:module";',
  'import m = require("node:module");',
  'const m = await import("node:module");',
  'process.getBuiltinModule("module");',
  'process?.["getBuiltinModule"]("module");',
  'globalThis.process.getBuiltinModule("module");',
  "const { getBuiltinModule: get } = process;",
  'const { ["getBuiltinModule"]: get } = process;',
  'process[("getBuiltinModule")]("module");',
  'const name = "getBuiltinModule";',
  "Reflect.get(process, `getBuiltinModule`);",
  'process.mainModule?.require("@kite/data");',
  'import { getBuiltinModule as get } from "node:process";',
]) {
  test(`refuses a way to load any package unseen: ${code}`, () => {
    assert.match(
      onlyProblem({ "packages/core/http/src/a.ts": `export {};\n${code}` }),
      /^packages\/core\/http\/src\/a\.ts:2: .* \(module loader rule\)\. Import the package by its name\./,
    );
  });
}

test("accepts the module loader in scripts/, which are no package", () => {
  const text = 'import { createRequire } from "node:module";\nprocess.getBuiltinModule("module");';
  assert.deepEqual(problems({ "scripts/check/a.ts": text }), []);
});

const appPlugin = "apps/shop/plugins/mail";
for (const file of [
  "packages/core/http/src/a.cts",
  "packages/core/http/src/a.cjs",
  "packages/core/http/test/a.test.cts",
  `${appPlugin}/src/a.cts`,
]) {
  test(`refuses the CommonJS file ${file}, in which require() can have any name, and reports nothing else there`, () => {
    const text = 'const load = require;\nmodule.require("@kite/data");\nimport data = require("@kite/data");';
    const problem = onlyProblem({
      [file]: text,
      [`${appPlugin}/package.json`]: manifest(),
      [`${appPlugin}/tsconfig.json`]: tsconfig([], { extends: "../../../../tsconfig.base.json" }),
    });
    assert.ok(problem.startsWith(`${file}:1: `), problem);
    assert.match(problem, /\(module loader rule\)\. .*\.ts/);
  });
}

test("refuses a package whose .ts files would be CommonJS", () => {
  for (const type of ["commonjs", undefined]) {
    assert.match(
      onlyProblem({ "packages/core/contracts/package.json": manifest({ type }) }),
      /^packages\/core\/contracts\/package\.json: write "type": "module" \(module loader rule\)\. /,
    );
  }
});

test("reports the problems of a file in the order of its lines", () => {
  const text =
    'process.getBuiltinModule("fs");\nimport { createRequire } from "node:module";\nprocess.getBuiltinModule("os");';
  const lines = problems({ "packages/core/http/src/a.ts": text }).map((problem) => problem.split(":")[1]);
  assert.deepEqual(lines, ["1", "2", "3"]);
});

test("accepts what looks up a package without loading it, types of the loader, and its names in texts", () => {
  const text = [
    'import { findPackageJSON, isBuiltin } from "node:module";',
    'import type { createRequire } from "node:module";',
    'import { cwd } from "node:process";',
    "// process.getBuiltinModule and createRequire",
    'export const a = "Do not use getBuiltinModule";',
    "export const b = { require: [] };",
  ];
  assert.deepEqual(problems({ "packages/core/http/src/a.ts": text.join("\n") }), []);
});
