import assert from "node:assert/strict";
import { test } from "node:test";
import { tsconfig } from "./imports-example.ts";
import { checkPackageSettings, checkSharedSettings } from "./package-settings.ts";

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
