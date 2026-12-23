import assert from "node:assert/strict";
import { test } from "node:test";
import { checkImports } from "./imports.ts";
import { corePackages, manifest, tsconfig, workspace } from "./imports-example.ts";

const files = corePackages({ contracts: [], kernel: ["contracts"], testing: ["contracts", "kernel"] });
const problems = (changes: Record<string, string>) => checkImports({ ...files, ...changes }, "@kite").problems;

// No code that runs in an app may need `testing`. The tests of a package may (ADR 2, rule 3), also in `kernel`, which
// `testing` imports itself.
const kernelLists = (field: string) => {
  const own = { dependencies: workspace(["contracts"]) };
  const others = field === "dependencies" ? workspace(["contracts", "testing"]) : workspace(["testing"]);
  return { "packages/core/kernel/package.json": manifest({ ...own, [field]: others }) };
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
