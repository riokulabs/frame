// The tests inside other servers, with files that are planted: what may reach them, what they may use, and how strict they are.
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkOutsidePackages } from "../outside-packages/outside-packages.ts";
import { readImports } from "../source.ts";
import { checkReachOfServers, checkServerTests } from "./in-servers.ts";

const manifest = "tests/servers/package.json";
const settings = "tests/servers/tsconfig.json";
const code = { "tests/servers/express.server-test.ts": 'import express from "express";\n' };
const json = (value: object) => () => ({ ...value }) as Record<string, unknown>;

test("nothing outside of the folder imports what stands there, and the folder may use the helpers of tests/", () => {
  const imports = readImports({
    "tests/first.test.ts": 'import { a } from "./servers/list.ts";\n',
    "tests/support/b.ts": 'import { a } from "../servers";\n',
    "tests/servers/a.ts": 'import { b } from "../support/b.ts";\nimport { a } from "./list.ts";\n',
  });
  assert.deepEqual(
    imports.filter((item) => checkReachOfServers(item) !== undefined).map(({ file }) => file),
    ["tests/first.test.ts", "tests/support/b.ts"],
  );
});

test("the folder uses only the packages from outside that it lists", () => {
  const problemsWith = (lists: object) =>
    checkOutsidePackages({ "package.json": "{}", ...code, [manifest]: JSON.stringify(lists) }, "@unpublished").problems;
  assert.deepEqual(problemsWith({ devDependencies: { express: "5.3.0" } }), []);
  assert.deepEqual(problemsWith({}), [
    `tests/servers/express.server-test.ts:1: ${manifest} does not list "express" (outside package rule). Add it there.`,
  ]);
});

test("the types of the folder are checked as strictly as ours", () => {
  const right = { extends: "../../tsconfig.base.json", compilerOptions: { types: ["node"], noEmit: true } };
  assert.deepEqual(checkServerTests({}, json({})), []);
  assert.deepEqual(checkServerTests({ ...code, [settings]: "" }, json(right)), []);
  assert.equal(checkServerTests(code, json({})).length, 1);
  assert.equal(checkServerTests({ [settings]: "" }, json({ ...right, compilerOptions: { strict: false } })).length, 1);
});
