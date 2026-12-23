import assert from "node:assert/strict";
import { test } from "node:test";
import { checkImports } from "./imports.ts";
import { corePackages, manifest, tsconfig, workspace } from "./imports-example.ts";

const files = corePackages();
const problems = (changes: Record<string, string>) => checkImports({ ...files, ...changes }, "@kite").problems;

// No code that runs in an app may need `testing`. The tests of a package may (ADR 2, rule 3), also in `kernel`, which
// `testing` imports itself.
const kernelLists = (field: string) => {
  const own = { dependencies: workspace(["contracts"]) };
  const others = field === "dependencies" ? workspace(["contracts", "testing"]) : workspace(["testing"]);
  return { "packages/core/kernel/package.json": manifest({ ...own, [field]: others }) };
};
const passedOn = {
  ...kernelLists("devDependencies"),
  "packages/core/kernel/test/pass-on.ts": 'export * from "@kite/testing";',
};
const testingRefused = /kernel may not import testing \(import rule\)/;
const usesTesting: [name: string, changes: Record<string, string>, problem: RegExp | undefined][] = [
  ["a type in src", { "packages/core/kernel/src/a.ts": 'import type { A } from "@kite/testing";' }, testingRefused],
  [
    "a relative path in src",
    { "packages/core/kernel/src/a.ts": 'import "../../../public/testing/src/index.ts";' },
    testingRefused,
  ],
  ["an entry in dependencies", kernelLists("dependencies"), testingRefused],
  [
    "src, with the entry in devDependencies",
    { ...kernelLists("devDependencies"), "packages/core/kernel/src/a.ts": 'import "@kite/testing";' },
    testingRefused,
  ],
  [
    "a test, with the entry in devDependencies",
    { ...kernelLists("devDependencies"), "packages/core/kernel/test/a.test.ts": 'import "@kite/testing";' },
    undefined,
  ],
  [
    "a test, without an entry",
    { "packages/core/kernel/test/a.test.ts": 'import "@kite/testing";' },
    /does not list "@kite\/testing" \(dependency rule\)/,
  ],
  [
    "a relative path in a test",
    {
      ...kernelLists("devDependencies"),
      "packages/core/kernel/test/a.test.ts": 'import "../../../public/testing/src/index.ts";',
    },
    /\(relative path rule\)/,
  ],
  [
    "a dynamic import in src",
    { "packages/core/kernel/src/a.ts": 'export const load = () => import("@kite/testing");' },
    testingRefused,
  ],
  [
    "a test that passes it on to src",
    { ...passedOn, "packages/core/kernel/src/a.ts": 'export * from "../test/pass-on.ts";' },
    /src\/a\.ts:1: "\.\.\/test\/pass-on\.ts" leaves packages\/core\/kernel\/src \(relative path rule\)/,
  ],
  [
    "a test that passes it on to src, with a dynamic import",
    { ...passedOn, "packages/core/kernel/src/a.ts": 'export const load = () => import("../test/pass-on.ts");' },
    /src\/a\.ts:1: "\.\.\/test\/pass-on\.ts" leaves packages\/core\/kernel\/src \(relative path rule\)/,
  ],
  [
    "a reference, although kernel is built first",
    {
      "packages/core/kernel/tsconfig.json": tsconfig(["contracts"], {
        references: [{ path: "../contracts" }, { path: "../../public/testing" }],
      }),
    },
    /remove \{ "path": "\.\.\/\.\.\/public\/testing" \}/,
  ],
];
for (const [name, changes, problem] of usesTesting) {
  test(`kernel and testing: ${name} ${problem === undefined ? "passes" : "is refused"}`, () => {
    if (problem === undefined) {
      assert.deepEqual(problems(changes), []);
    } else {
      const found = problems(changes);
      assert.equal(found.length, 1, found.join("\n"));
      assert.match(found[0] ?? "", problem);
    }
  });
}

test("testing may import only what runtime may, and so neither sdk nor cli", () => {
  const from = "packages/public/testing";
  const others = ["sdk", "cli"];
  const added = others.flatMap((name) => [
    [`packages/public/${name}/package.json`, manifest({ dependencies: workspace(["contracts"]) })],
    [`packages/public/${name}/tsconfig.json`, tsconfig([], { references: [{ path: "../../core/contracts" }] })],
    [`${from}/src/${name}.ts`, `import "@kite/${name}";`],
  ]);
  const found = problems(Object.fromEntries(added)).filter((problem) => problem.startsWith(`${from}/`));
  assert.deepEqual(
    found.map((problem) => problem.split(". ")[0]).sort(),
    ["cli", "sdk"].map((name) => `${from}/src/${name}.ts:1: testing may not import ${name} (import rule)`),
  );
});
