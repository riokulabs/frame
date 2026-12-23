import assert from "node:assert/strict";
import { test } from "node:test";
import { checkLayout } from "../layout/layout.ts";
import { checkImports } from "./imports.ts";
import { corePackages, tsconfig } from "./imports-example.ts";
import { checkBuildList, checkPackageSettings, checkSharedSettings } from "./package-settings.ts";

const ofHttp = (changes: object) =>
  checkPackageSettings("packages/core/http", JSON.parse(tsconfig(["contracts", "kernel"], changes)));

function onlyProblem(problems: string[]): string {
  assert.equal(problems.length, 1, problems.join("\n"));
  return problems[0] ?? "";
}

for (const [name, changes, message] of [
  ["paths to the source", { compilerOptions: { paths: { "#rows": ["../data/src/index.ts"] } } }, 'remove "paths"'],
  ["paths to the types", { compilerOptions: { paths: { "#rows": ["../data/dist/index.d.ts"] } } }, 'remove "paths"'],
  [
    "paths under an allowed name",
    { compilerOptions: { paths: { "@kite/kernel": ["../data/dist/index.d.ts"] } } },
    'remove "paths"',
  ],
  ["paths inside the package", { compilerOptions: { paths: { "#rows": ["./src/rows.ts"] } } }, 'remove "paths"'],
  ["rootDirs", { compilerOptions: { rootDirs: ["src", "../data/dist"] } }, 'remove "rootDirs"'],
  ["typeRoots", { compilerOptions: { typeRoots: ["../data/dist"] } }, 'remove "typeRoots"'],
  ["baseUrl", { compilerOptions: { baseUrl: "../data" } }, 'remove "baseUrl"'],
  ["a setting that no package has", { compilerOptions: { strict: false } }, 'remove "strict"'],
  [
    "a path in types",
    { compilerOptions: { types: ["node", "../data/dist/index.d.ts"] } },
    'remove "../data/dist/index.d.ts" from "types"',
  ],
  [
    "a second file in extends",
    { extends: ["../../../tsconfig.base.json", "./more.json"] },
    '"extends" must be "../../../tsconfig.base.json"',
  ],
  ["another file in extends", { extends: "../data/tsconfig.json" }, '"extends" must be "../../../tsconfig.base.json"'],
  ["no extends", { extends: undefined }, '"extends" must be "../../../tsconfig.base.json"'],
  ["another folder in include", { include: ["src", "../data/src"] }, '"include" must be ["src"]'],
  ["no include", { include: undefined }, '"include" must be ["src"]'],
  ["files", { files: ["../data/src/index.ts"] }, 'remove "files"'],
  ["jsx", { compilerOptions: { jsx: "react-jsx" } }, 'remove "jsx"'],
  ["jsxImportSource", { compilerOptions: { jsxImportSource: "@kite/data" } }, 'remove "jsxImportSource"'],
] as const) {
  test(`refuses in the tsconfig.json of a package: ${name}`, () => {
    const found = onlyProblem(ofHttp(changes));
    assert.ok(found.startsWith(`packages/core/http/tsconfig.json: ${message} (package settings rule)`), found);
  });
}

for (const [name, settings, message] of [
  ["paths", { compilerOptions: { paths: { "#rows": ["./packages/core/data/src/index.ts"] } } }, 'remove "paths"'],
  ["rootDirs", { compilerOptions: { rootDirs: ["packages/core/data/dist"] } }, 'remove "rootDirs"'],
  ["typeRoots", { compilerOptions: { typeRoots: ["packages/core/data/dist"] } }, 'remove "typeRoots"'],
  ["baseUrl", { compilerOptions: { baseUrl: "packages" } }, 'remove "baseUrl"'],
  [
    "a path in types",
    { compilerOptions: { types: ["./packages/core/data/dist/index.d.ts"] } },
    'remove "./packages/core/data/dist/index.d.ts" from "types"',
  ],
  ["extends", { extends: "./more.json" }, 'remove "extends"'],
  ["jsx", { compilerOptions: { jsx: "react-jsx" } }, 'remove "jsx"'],
  ["jsxImportSource", { compilerOptions: { jsxImportSource: "@kite/data" } }, 'remove "jsxImportSource"'],
  ["jsxFactory", { compilerOptions: { jsxFactory: "h" } }, 'remove "jsxFactory"'],
  ["jsxFragmentFactory", { compilerOptions: { jsxFragmentFactory: "f" } }, 'remove "jsxFragmentFactory"'],
] as const) {
  test(`refuses in the shared tsconfig.base.json: ${name}`, () => {
    const found = onlyProblem(checkSharedSettings(settings));
    assert.ok(found.startsWith(`tsconfig.base.json: ${message} (package settings rule)`), found);
  });
}

test('accepts "types" for Node.js, and other settings in the shared file', () => {
  assert.deepEqual(ofHttp({ compilerOptions: { lib: ["es2024"], types: ["node"] } }), []);
  assert.deepEqual(checkSharedSettings({ compilerOptions: { strict: true, types: [] } }), []);
});

const folders = ["packages/core/data", "packages/core/http"];
const buildList = (paths: string[], changes: object = {}) => ({
  files: [],
  references: paths.map((path) => ({ path })),
  ...changes,
});

test("accepts a build list with the folder of each package, in any order", () => {
  assert.deepEqual(checkBuildList(JSON.stringify(buildList(["core/http", "core/data"])), folders), []);
});

const both = ["core/data", "core/http"];
for (const [name, list, message] of [
  ["a settings file", buildList([...both, "core/http/build.json"]), 'remove { "path": "core/http/build.json" }'],
  ["a folder that is no package", buildList([...both, "core/http/src"]), 'remove { "path": "core/http/src" }'],
  ["a package twice", buildList([...both, "core/data"]), 'remove { "path": "core/data" }'],
  ["another way to write a path", buildList([...both, "./core/http"]), 'remove { "path": "./core/http" }'],
  ["include", buildList(both, { include: ["core/data/src"] }), 'remove "include"'],
  ["a missing package", buildList(["core/http"]), 'add { "path": "core/data" }'],
  ["extends", buildList(both, { extends: "../more.json" }), 'remove "extends"'],
  ["compilerOptions", buildList(both, { compilerOptions: { jsx: "react-jsx" } }), 'remove "compilerOptions"'],
  ["a file", buildList(both, { files: ["core/data/src/index.ts"] }), '"files" must be []'],
  ["no files", buildList(both, { files: undefined }), '"files" must be []'],
] as const) {
  test(`refuses in the build list: ${name}`, () => {
    const found = onlyProblem(checkBuildList(JSON.stringify(list), folders));
    assert.ok(found.startsWith(`packages/tsconfig.json: ${message}`), found);
    assert.ok(found.includes(" (build list rule). "), found);
  });
}

test("refuses a second settings file in the place of a package, in the build list and in references", () => {
  const files = {
    ...corePackages({ contracts: [], kernel: ["contracts"] }),
    "packages/core/kernel/tsconfig.json": tsconfig(["contracts", "contracts/build.json"]),
    "packages/tsconfig.json": JSON.stringify(buildList(["core/contracts/build.json", "core/kernel"])),
  };
  assert.deepEqual(
    [...checkLayout(files, Object.keys(files)).problems, ...checkImports(files, "@kite").problems]
      .filter((problem) => problem.includes("references"))
      .map((problem) => problem.split(" (")[0]),
    [
      'packages/tsconfig.json: add { "path": "core/contracts" } to "references"',
      'packages/tsconfig.json: remove { "path": "core/contracts/build.json" } from "references"',
      'packages/core/kernel/tsconfig.json: remove { "path": "../contracts/build.json" } from "references"',
    ],
  );
});

test("refuses a comment in the build list, which the compiler would accept", () => {
  assert.match(
    onlyProblem(checkBuildList('{ "files": [] } // Notes.', folders)),
    /^packages\/tsconfig\.json: .*without comments/u,
  );
});
