import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { checkGuards, checkHiddenTests, checkTestFiles, checkTestRun, runByCi } from "./test-files.ts";

const script = 'node --test "tests/**/*.test.ts" "packages/*/*/test/**/*.test.ts" "scripts/**/*.test.ts"';

const root = join(import.meta.dirname, "../../..");

test("accepts code and tests in the folders that are checked", () => {
  const files = [
    "README.md",
    "packages/core/data/package.json",
    "packages/core/data/src/index.ts",
    "packages/core/data/test/deep/read.test.ts",
    "packages/core/data/test/rows.ts",
    "scripts/build.ts",
    "scripts/check/node-version.js",
    "tests/packages.test.ts",
  ];
  assert.deepEqual(checkTestFiles(files, script), { problems: [], note: "2 test files" });
});

const misplaced = [
  "tests/packages.spec.ts",
  "tests/packages.test.js",
  "tests/packages.tests.ts",
  "packages/core/data/test/read-test.ts",
  "packages/core/data/src/read.test.ts",
  "packages/core/data/tests/read.test.ts",
  "packages/core/data/test/read.spec.mts",
  "packages/core/data/test/helpers/rows.test.json",
  "docs/example.spec.md",
  "read.test.ts",
  "tests/Read.Test.ts",
  "scripts/check/names.spec.ts",
  "scripts/check/names_test.ts",
];

for (const file of misplaced) {
  test(`refuses a test that would not run: ${file}`, () => {
    const { problems } = checkTestFiles(["tests/good.test.ts", file], script);
    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? "", /: no test run reads this file\. /);
    assert.ok(problems[0]?.startsWith(`${file}:`));
  });
}

const databases = 'node run.ts "tests/**/*.db-test.ts" "packages/*/*/test/**/*.db-test.ts"';

test("the tests of an example run on the databases, and one that stands beside them is refused", () => {
  const { scripts } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const files = ["tests/a.test.ts", "examples/shop/routes/list.ts", "examples/shop/tests/roles.test.ts"];
  assert.deepEqual(checkTestFiles(files, scripts.test, "", scripts["test:db"]), {
    problems: [],
    note: "1 test files, and 1 that only test:db runs",
  });
  const { problems } = checkTestFiles([...files, "examples/shop/roles.test.ts"], scripts.test, "", scripts["test:db"]);
  assert.match(problems.join("\n"), /^examples\/shop\/roles\.test\.ts: no test run reads this file\.[^\n]*$/u);
  const hidden = { "examples/shop/tests/roles.test-db.ts": 'import { test } from "node:test";\n' };
  assert.equal(checkHiddenTests(hidden, `${scripts.test} ${scripts["test:db"]}`).length, 1);
});

test("knows the tests that need a database, and says that check leaves them out", () => {
  const files = ["tests/a.test.ts", "tests/b.db-test.ts", "packages/core/data/test/deep/read.db-test.ts"];
  assert.deepEqual(checkTestFiles(files, script, "", databases), {
    problems: [],
    note: "1 test files, and 2 that only test:db runs",
  });
  const text = 'import { test } from "node:test";\n';
  assert.deepEqual(checkHiddenTests({ "tests/b.db-test.ts": text }, `${script} ${databases}`), []);
});

test("refuses a test that needs a database where nothing runs it", () => {
  const file = "packages/core/data/test/read.db-test.ts";
  for (const [name, runs] of [
    [file, ""],
    ["packages/core/data/src/read.db-test.ts", databases],
    ["scripts/check/read.db-test.ts", databases],
  ] as const) {
    const { problems } = checkTestFiles(["tests/a.test.ts", name], script, "", runs);
    assert.equal(problems.length, 1, name);
    assert.ok(problems[0]?.startsWith(`${name}: nothing runs this test, which needs a database. `), problems[0]);
  }
});

test("a script counts only when a step of CI runs it", () => {
  const workflow = (line: string) => `    steps:\n      - name: Run the tests\n        ${line}\n`;
  assert.equal(runByCi("test:db", databases, workflow("run: node --run test:db")), databases);
  for (const line of ["run: node --run test", "# run: node --run test:db", "run: node --run test:db || true"]) {
    assert.equal(runByCi("test:db", databases, workflow(line)), "", line);
  }
});

const containers = 'node run.ts "tests/*.container.ts"';

test("knows the tests that run in containers, and says that check leaves them out", () => {
  const files = ["tests/a.test.ts", "tests/b.container.ts"];
  assert.deepEqual(checkTestFiles(files, script, containers), {
    problems: [],
    note: "1 test files, and 1 that only test:container runs",
  });
  const text = 'import { test } from "node:test";\n';
  assert.deepEqual(checkHiddenTests({ "tests/b.container.ts": text }, `${script} ${containers}`), []);
});

test("refuses a test for a container where a plain `node --test` finds it, or where nothing runs it", () => {
  for (const file of [
    "packages/core/data/test/b.container.ts",
    "packages/core/data/src/b.container.ts",
    "tests/deep/b.container.ts",
    "tests/test/b.container.ts",
    "tests/test-b.container.ts",
    "tests/b.container.mts",
  ]) {
    const { problems } = checkTestFiles(["tests/a.test.ts", file], script, containers);
    assert.equal(problems.length, 1, file);
    assert.ok(problems[0]?.startsWith(`${file}: a test for a container is tests/<name>.container.ts`), problems[0]);
  }
  const { problems } = checkTestFiles(["tests/a.test.ts", "tests/b.container-test.ts"], script, containers);
  assert.match(problems.join("\n"), /^tests\/b\.container-test\.ts: no test run reads this file/);
});

test("refuses a test for a container that does not begin with the guard", () => {
  const guard = 'import "../scripts/check/containers/in-container.ts";';
  const rest = 'import { test } from "node:test";\n';
  const check = (text: string) => checkGuards({ "tests/a.container.ts": text, "tests/b.test.ts": rest }, containers);
  assert.deepEqual(check(`${guard}\n${rest}`), []);
  for (const text of [
    "",
    rest,
    `${rest}${guard}\n`,
    `// ${guard}\n${rest}`,
    `/*\n${guard}\n*/\n${rest}`,
    `import "./other.ts"; ${guard}\n`,
    `${guard} process.exit();\n`,
    `import type {} from "../scripts/check/containers/in-container.ts";\n${rest}`,
  ]) {
    const problems = check(text);
    assert.equal(problems.length, 1, text);
    assert.match(
      problems[0] ?? "",
      /^tests\/a\.container\.ts:1: the first line has to be import "\.\.\/scripts\/check\/containers\/in-container\.ts";/,
    );
  }
});

test("follows the patterns of the test script", () => {
  const { problems } = checkTestFiles(["tests/a.test.ts", "scripts/b.test.ts"], 'node --test "tests/**/*.test.ts"');
  assert.equal(problems.length, 1);
  assert.match(problems[0] ?? "", /^scripts\/b\.test\.ts: no test run reads this file/);
});

test("refuses code in a folder that the compiler does not read", () => {
  assert.match(
    checkTestFiles(["tests/a.test.ts", "packages/core/data/bench/a.ts"], script).problems.join("\n"),
    /bench\/a\.ts: the type check does not read/,
  );
});

test("refuses a repository without test files", () => {
  assert.match(checkTestFiles(["scripts/build.ts"], script).problems.join("\n"), /no test files/);
});

for (const text of [
  'import { test } from "node:test";',
  'import { it as check } from "node:test";',
  'import { describe, mock } from "node:test";',
  'import { suite } from "node:test";',
  'import test from "node:test";',
  'import * as runner from "node:test";',
  'export * from "node:test";',
  'const { test } = await import("node:test");',
  'const runner = await import("node:test");',
  'import { expectFailure } from "node:test";',
  'const { ["test"]: check } = await import("node:test");',
]) {
  test(`refuses a file that does not run and has: ${text}`, () => {
    const problems = checkHiddenTests({ "packages/core/data/test/limits.ts": `\n${text}\n` }, script);
    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? "", /^packages\/core\/data\/test\/limits\.ts:2: .*End its name in "\.test\.ts"/);
  });
}

test("accepts a helper that cannot define a test, and any import in a test file", () => {
  const helpers = [
    "export const rows = 3;",
    'import type { TestContext } from "node:test";',
    'import { type test, mock } from "node:test";',
    'import { after, afterEach, before, beforeEach } from "node:test";',
    'const { mock } = await import("node:test");',
    'export type Test = typeof import("node:test");',
  ];
  const files = Object.fromEntries(helpers.map((text, index) => [`packages/core/data/test/helper${index}.ts`, text]));
  const testFile = { "packages/core/data/test/limits.test.ts": 'import { test } from "node:test";' };
  assert.deepEqual(checkHiddenTests({ ...files, ...testFile }, script), []);
});

test("reads how many tests ran", () => {
  assert.deepEqual(checkTestRun("✔ one (1ms)\nℹ tests 12\nℹ suites 0\nℹ pass 11\nℹ fail 0\nℹ skipped 1\n"), {
    problems: [],
    note: "11 passed, 1 skipped",
  });
});

test("fails when no test ran, or when the report cannot be read", () => {
  assert.match(checkTestRun("ℹ tests 0\nℹ pass 0\nℹ fail 0\nℹ skipped 0\n").problems.join("\n"), /No test ran/);
  assert.match(checkTestRun("ℹ tests 3\nℹ pass 0\nℹ fail 0\nℹ skipped 3\n").problems.join("\n"), /No test ran/);
  assert.match(checkTestRun("").problems.join("\n"), /No test ran/);
});

for (const file of ["packages/core/data/test/a.test.ts", "tests/a.test.ts", "scripts/check/a.test.ts"]) {
  test(`the type check finds a type error in ${file}`, (context) => {
    const folder = mkdtempSync(join(tmpdir(), "types-"));
    context.after(() => rmSync(folder, { recursive: true }));
    for (const config of ["package.json", "tsconfig.json", "tsconfig.base.json"]) {
      copyFileSync(join(root, config), join(folder, config));
    }
    symlinkSync(join(root, "node_modules"), join(folder, "node_modules"));
    // One correct file, so that the compiler has something to read in any case.
    mkdirSync(join(folder, "scripts"));
    writeFileSync(join(folder, "scripts/good.ts"), "export {};\n");
    mkdirSync(dirname(join(folder, file)), { recursive: true });
    writeFileSync(join(folder, file), 'export const total: number = "one";\n');
    const { status, stdout } = spawnSync(
      join(root, "node_modules/.bin/tsc"),
      ["--project", folder, "--pretty", "false"],
      {
        encoding: "utf8",
      },
    );
    assert.match(stdout, /a\.test\.ts\(1,14\): error TS2322/);
    assert.notEqual(status, 0);
  });
}

test("fails for a test file that holds no tests, which the runner counts as one that passed", () => {
  const { problems } = checkTestRun("✔ tests/a.test.ts (90ms)\n✔ names b.test.ts (1ms)\nℹ pass 2\nℹ skipped 0\n");
  assert.deepEqual(problems, ["tests/a.test.ts holds no tests. Add one, or remove the file."]);
  assert.equal(checkTestRun("✔ tests/a.container.ts (90ms)\nℹ pass 1\n").problems.length, 1);
});

test("a test inside another server counts if CI runs it, and stands nowhere else", () => {
  const servers = 'node --test "tests/servers/*.server-test.ts"';
  const file = "tests/servers/hono.server-test.ts";
  assert.deepEqual(checkTestFiles(["tests/a.test.ts", file], script, "", "", servers), {
    problems: [],
    note: "1 test files, and 1 that only test:servers runs",
  });
  for (const [name, runs] of [
    [file, ""],
    ["packages/core/http/test/hono.server-test.ts", servers],
  ] as const) {
    assert.match(
      checkTestFiles(["tests/a.test.ts", name], script, "", "", runs).problems.join("\n"),
      /nothing runs this/,
    );
  }
});
