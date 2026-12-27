import assert from "node:assert/strict";
import { test } from "node:test";
import { checkOutsidePackages } from "../outside-packages/outside-packages.ts";
import { checkImports } from "./imports.ts";
import { corePackages } from "./imports-example.ts";

const folder = "comparisons/payload";
const base = "../../../tsconfig.base.json";
const usual = {
  [`${folder}/package.json`]: JSON.stringify({ type: "module", dependencies: { payload: "3.95.0" } }),
  [`${folder}/with-payload/tsconfig.json`]: JSON.stringify({ extends: base, compilerOptions: { types: ["node"] } }),
};
const problemsOf = (files: Record<string, string>) =>
  checkImports({ ...corePackages(), ...usual, ...files }, "@kite").problems;

function refused(files: Record<string, string>, message: RegExp) {
  const problems = problemsOf(files);
  assert.equal(problems.length, 1, problems.join("\n"));
  assert.match(problems[0] ?? "", message);
}

test("accepts our packages by name, own files, and Payload in with-payload/", () => {
  const files = {
    [`${folder}/data.ts`]: 'import { a } from "@kite/data";\nimport "node:fs";',
    [`${folder}/test/data.test.ts`]: 'import "../data.ts";',
    [`${folder}/with-payload/ask.ts`]: 'import { getPayload } from "payload";\nimport "../data.ts"; import "./b.ts";',
  };
  assert.deepEqual(problemsOf(files), []);
  assert.deepEqual(checkOutsidePackages({ ...usual, ...files }, "@kite").problems, []);
});

for (const [from, message] of [
  ["../../packages/core/data/src/index.ts", /goes into a package/],
  ["./node_modules/payload/index.js", /goes into a package/],
  ["@kite/data/src/rows.ts", /is not in the "exports"/],
] as const) {
  test(`refuses in the comparison: ${from}`, () => {
    for (const place of ["", "with-payload/"]) {
      const path = place === "" || !from.startsWith("../") ? from : `../${from}`;
      refused({ [`${folder}/${place}a.ts`]: `import "${path}";` }, message);
    }
  });
}

for (const file of [
  "packages/core/data/src/a.ts",
  "packages/core/data/test/a.ts",
  "tests/a/b.test.ts",
  "scripts/a.ts",
]) {
  test(`refuses in ${file} an import from a comparison`, () => {
    const up = "../".repeat(file.split("/").length - 1);
    refused({ [file]: `import "${up}comparisons/payload/data.ts";` }, /goes into a comparison/);
  });
}

for (const text of [
  'import "../with-payload/a.ts";',
  'import type { A } from "../with-payload/a.ts";',
  'export * from "../with-payload/a.ts";',
  'export type { A } from "../with-payload/a.ts";',
  'const a = await import("../with-payload/a.ts");',
  'type A = import("../with-payload/a.ts").A;',
  'import a = require("../with-payload/a.ts");',
  'import "../%77ith-payload/a.ts";',
  '/// <reference path="../with-payload/a.ts" />',
]) {
  test(`(S) refuses outside of with-payload/: ${text}`, () => {
    refused({ [`${folder}/test/a.test.ts`]: text }, /a\.test\.ts:1: .* needs Payload, which is not installed here/);
    refused({ [`${folder}/a.ts`]: text.replace("../", "./") }, /a\.ts:1: .* needs Payload/);
  });
}

test("(S) refuses each way to load a file that no check can follow", () => {
  refused({ [`${folder}/a.ts`]: "const a = await import(process.argv[2] as string);" }, /cannot follow this import/);
  const loader = 'import { createRequire } from "node:module";\ncreateRequire(import.meta.url)("./with-payload/a.ts");';
  refused({ [`${folder}/a.ts`]: loader }, /createRequire from "node:module" can load any package/);
  refused({ [`${folder}/a.cts`]: 'require("./with-payload/a.ts");' }, /a\.cts:1: write a \.ts file/);
  const noModule = { [`${folder}/package.json`]: "{}", [`${folder}/a.ts`]: "export {};" };
  refused(noModule, /package\.json: write "type": "module"/);
});

test("(S) refuses settings for with-payload/ that are not as strict as ours, or none", () => {
  const code = { [`${folder}/with-payload/a.ts`]: "export {};" };
  const place = `${folder}/with-payload/tsconfig.json`;
  const settings = (fields: object) => ({ ...code, [place]: JSON.stringify({ extends: base, ...fields }) });
  const { [place]: _, ...without } = usual;
  assert.match(checkImports({ ...corePackages(), ...without, ...code }, "@kite").problems.join("\n"), /is missing/);
  refused(settings({ extends: "./other.json" }), /"extends" must be/);
  for (const option of ["strict", "noUncheckedIndexedAccess", "noImplicitAny", "paths"]) {
    refused(settings({ compilerOptions: { [option]: false } }), new RegExp(`remove "${option}"`));
  }
  refused(settings({ exclude: ["a.ts"] }), /remove "exclude"/);
});

test("(S) refuses a package from outside that is not installed, or that the folder does not list", () => {
  const outside = (file: string, from: string) =>
    checkOutsidePackages({ ...usual, [`${folder}/${file}`]: `import type { A } from "${from}";` }, "@kite").problems;
  for (const file of ["a.ts", "test/a.test.ts"]) {
    assert.match(outside(file, "payload").join("\n"), /:1: "payload" is not installed here/);
    assert.match(outside(file, "semver").join("\n"), /:1: "semver" is not installed here/);
  }
  assert.match(outside("with-payload/a.ts", "next/server").join("\n"), /package\.json does not list "next"/);
  assert.match(outside("with-payload/a.ts", "payload/../next").join("\n"), /leads out of the package/);
});

const second = "comparisons/fastify-and-nestjs";
const up = "../../../../tsconfig.base.json";
const ofSecond = (nest: object = {}, fastify: object = {}) => ({
  [`${second}/package.json`]: JSON.stringify({ type: "module", dependencies: { fastify: "5.12.10" } }),
  [`${second}/with-packages/fastify/tsconfig.json`]: JSON.stringify({ extends: up, compilerOptions: fastify }),
  [`${second}/with-packages/nestjs/tsconfig.json`]: JSON.stringify({ extends: up, compilerOptions: nest }),
});
test("(S) the comparison with Fastify and NestJS has the same rules, and only NestJS gets its decorators", () => {
  const decorators = { experimentalDecorators: true, emitDecoratorMetadata: true };
  const code = {
    [`${second}/with-packages/fastify/a.ts`]: 'import "fastify";',
    [`${second}/with-packages/nestjs/b.ts`]: "",
  };
  assert.deepEqual(problemsOf({ ...ofSecond(decorators), ...code }), []);
  refused(
    { ...ofSecond({}, { experimentalDecorators: true }), ...code },
    /fastify\/tsconfig\.json: remove "experimentalDecorators"/,
  );
  refused({ ...ofSecond({ strict: false }), ...code }, /nestjs\/tsconfig\.json: remove "strict"/);
  const at = (file: string, text: string) => ({ ...ofSecond(), [`${second}/${file}`]: text });
  refused(at("with-packages/a.ts", ""), /with-packages\/a\.ts:1: no tsconfig\.json/);
  refused(at("a.ts", 'import "./with-packages/fastify/b.ts";'), /needs Fastify or NestJS, which is not installed here/);
  refused(at("a.ts", 'import "../payload/data.ts";'), /goes into a comparison/);
  refused({ "tests/a.test.ts": `import "../${second}/a.ts";` }, /goes into a comparison/);
  const outside = checkOutsidePackages(at("a.ts", 'import "fastify";'), "@kite").problems;
  assert.match(
    outside.join("\n"),
    /"fastify" is not installed here .* stands in comparisons\/fastify-and-nestjs\/with-packages\//,
  );
});
