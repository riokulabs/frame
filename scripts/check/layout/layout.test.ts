import assert from "node:assert/strict";
import { test } from "node:test";
import { checkLayout } from "./layout.ts";

const layoutOf = (files: Record<string, string>, paths = Object.keys(files)) => checkLayout(files, paths);

const kernel = "packages/core/kernel";
const manifest = (...entries: string[]) =>
  JSON.stringify({ exports: Object.fromEntries(entries.map((entry) => [entry, "./dist/index.js"])) });

const listOf = (...paths: string[]) => JSON.stringify({ files: [], references: paths.map((path) => ({ path })) });

/** A package that follows every rule, with files in folders one and two deep. */
const good = {
  "packages/tsconfig.json": listOf("core/kernel"),
  [`${kernel}/package.json`]: manifest("."),
  [`${kernel}/tsconfig.json`]: "{}",
  [`${kernel}/src/index.ts`]:
    '// What others may use.\nexport { load } from "./load/load.ts";\nexport type { App } from "./app.ts";\n',
  [`${kernel}/src/app.ts`]: "export interface App { name: string }\n",
  [`${kernel}/src/load/load.ts`]:
    'import { read } from "./read/read.ts";\nimport "../app.ts";\nexport const load = read;\n',
  [`${kernel}/src/load/read/read.ts`]: 'import "../load.ts";\nimport "../../run/run.ts";\nimport "./lines.ts";\n',
  [`${kernel}/src/load/read/lines.ts`]: "export {};\n",
  [`${kernel}/src/run/run.ts`]: "export {};\n",
  [`${kernel}/src/run/start-order.ts`]: "export {};\n",
  [`${kernel}/test/app.types.test.ts`]: "",
  [`${kernel}/test/load/read/lines.test.ts`]: 'import "../../../src/load/read/lines.ts";\n',
  [`${kernel}/test/load/fixtures/broken/other.test.ts`]: "",
  [`${kernel}/test/load/a-broken-file.test.ts`]: "",
  [`${kernel}/test/support/rows.ts`]: "",
};

test("accepts a package that follows every rule", () => {
  assert.deepEqual(layoutOf(good), { problems: [], note: "1 packages" });
});

const src = (path: string, text = "export {};\n") => ({ [`${kernel}/src/${path}`]: text });

const refused: Record<string, [changes: Record<string, string>, expected: RegExp]> = {
  "a package outside the groups": [
    { "packages/kernel/src/index.ts": "", "packages/kernel/package.json": "{}" },
    /^packages\/kernel: .*packages\/core\/, packages\/public\/, packages\/capabilities\/, packages\/plugins\/.*\(group rule\)/,
  ],
  "a group called apps in packages/": [
    { "packages/apps/shop/package.json": "{}" },
    /^packages\/apps: .*\(group rule\)/,
  ],
  "a folder named after a kind": [
    src("helpers/helpers.ts"),
    /^packages\/core\/kernel\/src\/helpers\/helpers\.ts: "helpers" .*\(subject rule\)/,
  ],
  "a file named after a kind": [src("run/types.ts"), /src\/run\/types\.ts: "types" .*\(subject rule\)/],
  "a folder three deep": [src("load/read/deep/deep.ts"), /deep\.ts: .*two folders.*\(depth rule\)/],
  "a folder without its door": [
    src("settings/secret.ts"),
    /^packages\/core\/kernel\/src\/settings: .*settings\/settings\.ts.*\(door rule\)/,
  ],
  "an import past the door": [
    src("app.ts", 'export {};\nimport "./run/start-order.ts";\n'),
    /src\/app\.ts:2: .*Import "\.\/run\/run\.ts".*\(door rule\)/,
  ],
  "an import past the door of another folder": [
    src("run/start-order.ts", 'import "../load/%72ead/read.ts";\n'),
    /start-order\.ts:1: .*Import "\.\.\/load\/load\.ts".*\(door rule\)/,
  ],
  "an import of an inner door, past the outer one": [
    src("app.ts", 'import "./load/read/load.ts";\n'),
    /src\/app\.ts:1: .*Import "\.\/load\/load\.ts".*\(door rule\)/,
  ],
  "an index.ts in an inner folder": [src("run/index.ts"), /src\/run\/index\.ts: .*\(index rule\)/],
  "code in index.ts": [
    src("index.ts", 'export { a } from "./app.ts";\nexport const b = 1;\n'),
    /src\/index\.ts:2: .*\(index rule\)/,
  ],
  "an import and a separate export in index.ts": [
    src("index.ts", 'import { a } from "./app.ts";\n'),
    /src\/index\.ts:1: .*\(index rule\)/,
  ],
  "a name of its own in index.ts": [src("index.ts", "export { a };\n"), /src\/index\.ts:1: .*\(index rule\)/],
  "a second entry": [
    { [`${kernel}/package.json`]: manifest(".", "./inner") },
    /^packages\/core\/kernel\/package\.json: .*"\.\/inner".*\(entry rule\)/,
  ],
  "an entry that leads to an inner file": [
    {
      [`${kernel}/package.json`]: JSON.stringify({
        exports: { ".": { types: "./dist/index.d.ts", default: "./dist/load/load.js" } },
      }),
    },
    /^packages\/core\/kernel\/package\.json: .*"\.\/dist\/load\/load\.js".*\(entry rule\)/,
  ],
  "a test folder that src does not have": [
    { [`${kernel}/test/lines/lines.test.ts`]: "" },
    /^packages\/core\/kernel\/test\/lines\/lines\.test\.ts: .*src\/lines\/.*\(test path rule\)/,
  ],
  "a test folder named after a kind": [
    { [`${kernel}/test/helpers.ts`]: "" },
    /^packages\/core\/kernel\/test\/helpers\.ts: "helpers" .*\(subject rule\)/,
  ],
  "everything of a file, passed on without names": [
    src("index.ts", 'export * from "./app.ts";\n'),
    /src\/index\.ts:1: .*\(index rule\)/,
  ],
  "everything of a file, passed on under one name": [
    src("index.ts", 'export * as app from "./app.ts";\n'),
    /src\/index\.ts:1: .*\(index rule\)/,
  ],
  "all types of a file, passed on under one name": [
    src("index.ts", 'export type * as app from "./app.ts";\n'),
    /src\/index\.ts:1: .*\(index rule\)/,
  ],
};

for (const [name, [changes, expected]] of Object.entries(refused)) {
  test(`refuses ${name}`, () => {
    const { problems } = layoutOf({ ...good, ...changes });
    assert.equal(problems.length, 1, problems.join("\n"));
    assert.match(problems[0] ?? "", expected);
  });
}

const missing = (files: Record<string, string>) =>
  layoutOf(files).problems.map((problem) => problem.split(" (")[0] ?? problem);

test("names each part of a package that is missing", () => {
  assert.deepEqual(missing({ [`${kernel}/src/app.ts`]: "" }), [
    `${kernel}: package.json is missing`,
    `${kernel}: tsconfig.json is missing`,
    `${kernel}: src/index.ts is missing`,
    `${kernel}: test/ is missing`,
    `${kernel}/package.json: "exports" needs the entry "."`,
  ]);
});

const sdk = "packages/public/sdk";
const files = (folder: string, index: string) => ({
  [`${folder}/package.json`]: manifest("."),
  [`${folder}/tsconfig.json`]: "{}",
  [`${folder}/src/index.ts`]: index,
});

test("outside the core, a package needs a README.md, and before its first code no test", () => {
  assert.deepEqual(missing(files(sdk, "export {};\n")), [`${sdk}: README.md is missing`]);
  assert.deepEqual(missing(files(kernel, "export {};\n")), []);
});

test("sdk names what it passes on from contracts too", () => {
  const passedOn = (text: string) => missing({ ...files(sdk, text), [`${sdk}/README.md`]: "" });
  assert.deepEqual(passedOn('export { a } from "@kite/contracts";\n'), []);
  assert.equal(passedOn('export * from "@kite/contracts";\n').length, 1);
  assert.equal(passedOn('export * as contracts from "@kite/contracts";\n').length, 1);
});

const plugin = "packages/plugins/mail";
const goodPlugin = (folder: string) => ({
  ...good,
  // The list names what stands in packages/, so not a plugin inside an app.
  "packages/tsconfig.json": folder === plugin ? listOf("core/kernel", "plugins/mail") : listOf("core/kernel"),
  [`${folder}/package.json`]: manifest("."),
  [`${folder}/tsconfig.json`]: "{}",
  [`${folder}/README.md`]: "# Mail\n",
  [`${folder}/src/index.ts`]:
    'import { definePlugin } from "@kite/sdk";\nimport { send } from "./send.ts";\n' +
    'export default definePlugin({ key: "mail", services: { send } });\nexport type { Mail } from "./send.ts";\n',
  [`${folder}/src/send.ts`]: "export {};\n",
  [`${folder}/test/send.test.ts`]: "",
});

test("the index.ts of a plugin is the plugin itself, also of a plugin inside an app", () => {
  for (const folder of [plugin, "apps/shop/plugins/mail"]) {
    assert.deepEqual(layoutOf(goodPlugin(folder)), { problems: [], note: "2 packages" });
    const { problems } = layoutOf({ ...goodPlugin(folder), [`${folder}/src/index.ts`]: "export const a = 1;\n" });
    assert.equal(problems.length, 1, problems.join("\n"));
    assert.ok(problems[0]?.startsWith(`${folder}/src/index.ts:1: `), problems[0]);
    assert.match(problems[0] ?? "", /export default definePlugin.*\(index rule\)/);
  }
});

test("a plugin needs tests even when index.ts is all of it", () => {
  const index = 'import { definePlugin } from "@kite/sdk";\nexport default definePlugin({ key: "mail" });\n';
  assert.deepEqual(missing({ ...files(plugin, index), [`${plugin}/README.md`]: "" }), [`${plugin}: test/ is missing`]);
});

test("accepts every file that a package may hold", () => {
  const files = { ...goodPlugin(plugin), "packages/capabilities/notify/README.md": "" };
  const paths = [
    `${kernel}/README.md`,
    `${kernel}/test/fixtures/broken.sql`,
    `${kernel}/test/load/fixtures/app/run.sh`,
    `${plugin}/plugin.manifest.json`,
    `${plugin}/schema/ticket.json`,
    "packages/capabilities/notify/capability.manifest.json",
  ];
  const { problems } = layoutOf(files, [...Object.keys(files), ...paths]);
  assert.deepEqual(
    problems.filter((problem) => problem.includes("(file rule)")),
    [],
  );
});

test("refuses every other file in a package, and says where it belongs", () => {
  for (const path of [
    `${kernel}/step2.py`,
    `${kernel}/notes.md`,
    `${kernel}/build.ts`,
    `${kernel}/.env.local`,
    `${kernel}/scripts/fixtures/move.ts`,
    `${kernel}/plugin.manifest.json`,
    `${kernel}/schema/ticket.json`,
    `${kernel}/src/load/query.sql`,
    `${kernel}/src/fixtures/rows.json`,
    `${kernel}/src/old.js`,
    `${kernel}/test/rows.json`,
    `${kernel}/test/support/run.sh`,
  ]) {
    const { problems } = layoutOf(good, [...Object.keys(good), path]);
    assert.equal(problems.length, 1, `${path}\n${problems.join("\n")}`);
    assert.ok(problems[0]?.startsWith(`${path}: `), problems[0]);
    assert.match(problems[0] ?? "", /\(file rule\).*src\/.*test\/fixtures\//);
  }
});

test("refuses a file beside the packages", () => {
  for (const path of ["packages/step2.py", "packages/core/step2.py"]) {
    const { problems } = layoutOf(good, [...Object.keys(good), path]);
    assert.equal(problems.length, 1, problems.join("\n"));
    assert.ok(problems[0]?.startsWith(`${path}: `), problems[0]);
  }
});

test("refuses a second package.json inside a package, which could make its .ts files CommonJS", () => {
  const plugin = "apps/shop/plugins/mail";
  const own = [...Object.keys(good), "package.json", "apps/shop/package.json", `${plugin}/package.json`];
  assert.deepEqual(layoutOf(good, own).problems, []);
  for (const folder of [`${kernel}/src/load`, `${kernel}/test`, `${kernel}/test/fixtures/a`, `${plugin}/src`]) {
    const { problems } = layoutOf(good, [...own, `${folder}/package.json`]);
    assert.equal(problems.length, 1, problems.join("\n"));
    assert.ok(problems[0]?.startsWith(`${folder}/package.json: a package has one package.json`), problems[0]);
  }
});
