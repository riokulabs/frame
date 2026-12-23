import assert from "node:assert/strict";
import { test } from "node:test";
import { checkImports } from "./imports.ts";

// Written by hand from the design, and not read from the check.
const mayImport: Record<string, string[]> = {
  contracts: [],
  conditions: ["contracts"],
  schema: ["contracts", "conditions"],
  kernel: ["contracts"],
  database: ["contracts", "conditions", "schema"],
  access: ["contracts", "conditions", "schema"],
  data: ["contracts", "conditions", "schema", "database", "access"],
  actions: ["contracts", "conditions", "schema", "access", "data"],
  jobs: ["contracts", "database", "data", "actions"],
  "control-plane": ["contracts", "schema", "data", "actions"],
  http: ["contracts", "kernel"],
  runtime: [
    ...["contracts", "conditions", "schema", "kernel", "database", "access", "data", "actions", "jobs"],
    ...["control-plane", "http"],
  ],
};
const packages = Object.keys(mayImport);

const manifest = (fields: object = {}) => JSON.stringify({ exports: { ".": "./dist/index.js" }, ...fields });
const workspace = (names: string[]) => Object.fromEntries(names.map((name) => [`@kite/${name}`, "workspace:*"]));
const tsconfig = (names: string[], changes: object = {}) =>
  JSON.stringify({
    extends: "../../tsconfig.base.json",
    compilerOptions: { composite: true, rootDir: "src", outDir: "dist", tsBuildInfoFile: "dist/.tsbuildinfo" },
    include: ["src"],
    references: names.map((name) => ({ path: `../${name}` })),
    ...changes,
  });

/** Twelve packages that follow every rule and list all they may import, with `changes` on top. */
const repository = (changes: Record<string, string> = {}) => ({
  ...Object.fromEntries(
    Object.entries(mayImport).flatMap(([name, others]) => [
      [`packages/${name}/package.json`, manifest({ dependencies: workspace(others) })],
      [`packages/${name}/tsconfig.json`, tsconfig(others)],
    ]),
  ),
  ...changes,
});
const problems = (changes: Record<string, string>) => checkImports(repository(changes), "@kite").problems;

function onlyProblem(changes: Record<string, string>): string {
  const found = problems(changes);
  assert.equal(found.length, 1, found.join("\n"));
  return found[0] ?? "";
}

const pairs = packages.flatMap((from) => packages.filter((to) => to !== from).map((to) => ({ from, to })));
const pairFiles = Object.fromEntries(
  pairs.map(({ from, to }) => [`packages/${from}/src/${to}.ts`, `import "@kite/${to}";\n`]),
);
const refusedPairs = pairs
  .filter(({ from, to }) => !mayImport[from]?.includes(to))
  .map(({ from, to }) => `packages/${from}/src/${to}.ts:1: ${from} may not import ${to} (import rule)`);

test("of all 132 pairs of packages, 41 may import and 91 may not", () => {
  assert.equal(pairs.length, 132);
  assert.equal(refusedPairs.length, 91);
  assert.deepEqual(
    problems(pairFiles)
      .map((problem) => problem.split(". ")[0])
      .sort(),
    refusedPairs.sort(),
  );
});

test("listing a forbidden package in package.json does not allow its import", () => {
  const listAll = Object.fromEntries(
    packages.map((name) => [
      `packages/${name}/package.json`,
      manifest({ dependencies: workspace(packages.filter((other) => other !== name)) }),
    ]),
  );
  const found = problems({ ...pairFiles, ...listAll }).map((problem) => problem.split(". ")[0] ?? "");
  assert.deepEqual(found.filter((problem) => problem.includes("/src/")).sort(), refusedPairs.sort());
  assert.equal(found.filter((problem) => problem.includes("package.json, dependencies: ")).length, 91);
});

test("a forbidden import says what is allowed and what to do", () => {
  assert.equal(
    onlyProblem({ "packages/http/src/a.ts": 'export {};\nimport { read } from "@kite/data";\n' }),
    "packages/http/src/a.ts:2: http may not import data (import rule). It may import: contracts, kernel. " +
      "Move the code to a package that may. The table is in scripts/check/imports.ts.",
  );
});

const forms: Record<string, (from: string) => string> = {
  import: (from) => `import { a } from "${from}";`,
  "import type": (from) => `import type { A } from "${from}";`,
  "export from": (from) => `export * from "${from}";`,
  "import()": (from) => `await import("${from}");`,
  "import() with backticks": (from) => `await import(\`${from}\`);`,
  "import() as a type": (from) => `export type A = import("${from}").A;`,
  "declare module": (from) => `export {};declare module "${from}" {}`,
  "reference types": (from) => `/// <reference types="${from}" />`,
};
for (const [name, write] of Object.entries(forms)) {
  test(`${name}: refuses a forbidden package, and one that package.json does not list`, () => {
    assert.match(
      onlyProblem({ "packages/http/src/a.ts": write("@kite/data") }),
      /http may not import data \(import rule\)/,
    );
    assert.match(
      onlyProblem({ "packages/http/src/a.ts": write("@kite/contracts"), "packages/http/package.json": manifest() }),
      /^packages\/http\/src\/a\.ts:1: packages\/http\/package\.json does not list "@kite\/contracts" \(dependency rule\)\. Add/,
    );
  });
}

for (const path of ["../../data/src/index.ts", "../../data/%73rc/index.ts", "../../%64ata/src/index.ts"]) {
  test(`refuses the relative path ${path} into a forbidden package`, () => {
    assert.match(
      onlyProblem({ "packages/http/src/a.ts": `import "${path}";` }),
      /http may not import data \(import rule\)/,
    );
  });
}

test("refuses a reference comment with a path into a forbidden package", () => {
  assert.match(
    onlyProblem({ "packages/http/src/a.ts": '/// <reference path="../../data/src/index.ts" />' }),
    /http may not import data \(import rule\)/,
  );
});

for (const call of [
  'import("@kite/data" as string)',
  'import(("@kite/data"))',
  'import("@kite/data" satisfies string)',
  'import("@kite/" + "data")',
  'import.source("@kite/data")',
]) {
  test(`refuses an import that the check cannot follow: ${call}`, () => {
    assert.match(
      onlyProblem({ "packages/http/src/a.ts": `export {};\nawait ${call};` }),
      /^packages\/http\/src\/a\.ts:2: .* \(plain import rule\)\. /,
    );
  });
}

for (const path of ["../../contracts/src/index.ts", "../node_modules/@kite/contracts/dist/index.js", "../../../a.ts"]) {
  test(`refuses the relative path ${path}, which leaves the package`, () => {
    assert.match(
      onlyProblem({ "packages/http/src/a.ts": `import "${path}";` }),
      /leaves packages\/http \(relative path/,
    );
  });
}

test("accepts comments, texts, other packages, a package's own files and its own name", () => {
  const text = [
    '// import "@kite/data";',
    "export const a = 'import \"@kite/data\"';",
    'import "node:fs";',
    'import "./b.ts";',
    'import "@kite/http";',
  ];
  assert.deepEqual(problems({ "packages/http/src/a.ts": text.join("\n") }), []);
});

test("tests in a package follow the same table", () => {
  assert.match(onlyProblem({ "packages/http/test/a.test.ts": 'import "@kite/data";' }), /http may not import data/);
});

test("a package in devDependencies is enough for tests, and not for src", () => {
  const files = {
    "packages/http/package.json": manifest({ devDependencies: workspace(["contracts"]) }),
    "packages/http/src/a.ts": 'import "@kite/contracts";',
    "packages/http/test/a.test.ts": 'import "@kite/contracts";',
  };
  assert.match(onlyProblem(files), /^packages\/http\/src\/a\.ts:1: .*\(dependency rule\)/);
});

for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
  test(`refuses a forbidden package in ${field}, also when nothing imports it`, () => {
    assert.match(
      onlyProblem({ "packages/http/package.json": manifest({ [field]: workspace(["data"]) }) }),
      new RegExp(`^packages/http/package\\.json, ${field}: http may not import data \\(import rule\\)`),
    );
  });
}

for (const [name, version] of [
  ["rows", "workspace:@kite/data@*"],
  ["rows", "link:../data"],
  ["@kite/contracts", "workspace:@kite/data@*"],
  ["rows", "../data"],
  ["rows", "~/data"],
  ["rows", "someone/data"],
  ["rows", "latest"],
]) {
  test(`refuses another name for a package: "${name}": "${version}"`, () => {
    assert.match(
      onlyProblem({ "packages/http/package.json": manifest({ dependencies: { [name ?? ""]: version } }) }),
      /can stand for another package/,
    );
  });
}

test("the root may not give a package another name either, because every package finds what the root lists", () => {
  assert.match(
    onlyProblem({ "package.json": manifest({ devDependencies: { rows: "./packages/data" } }) }),
    /^package\.json, devDependencies: "rows": "\.\/packages\/data" can stand for another package/,
  );
});

test("accepts versions and ranges of other packages", () => {
  const versions = ["1.2.3", "^1.2.3", "~1.2", ">=1.2.3 <2", "1.x || 2.0.0-beta.1", "1.2.3 - 2.3.4", "*"];
  const dependencies = Object.fromEntries(versions.map((version, index) => [`other${index}`, version]));
  const root = manifest({ devDependencies: { ...workspace(packages), ...dependencies } });
  assert.deepEqual(
    problems({ "package.json": root, "packages/contracts/package.json": manifest({ dependencies }) }),
    [],
  );
});

test('refuses "imports" in package.json, which can rename a package', () => {
  assert.match(
    onlyProblem({ "packages/http/package.json": manifest({ imports: { "#rows": "@kite/data" } }) }),
    /^packages\/http\/package\.json: remove "imports"/,
  );
});

for (const importer of ["http", "runtime"]) {
  test(`${importer} may not import a file that the exports of an allowed package do not list`, () => {
    assert.match(
      onlyProblem({ [`packages/${importer}/src/a.ts`]: 'import "@kite/contracts/dist/index.js";' }),
      /is not in the "exports" of packages\/contracts\/package\.json \(deep import rule\)\. .*: @kite\/contracts\.$/,
    );
  });
}

test("refuses a package that the table does not name", () => {
  assert.match(
    onlyProblem({ "packages/extra/package.json": manifest(), "packages/extra/src/a.ts": 'import "@kite/data";' }),
    /^packages\/extra: the import table does not name this package/,
  );
});

const ofHttp = (changes: object) => ({ "packages/http/tsconfig.json": tsconfig(["contracts", "kernel"], changes) });
const base = (settings: object) => ({ "tsconfig.base.json": JSON.stringify(settings) });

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
    { extends: ["../../tsconfig.base.json", "./more.json"] },
    '"extends" must be "../../tsconfig.base.json"',
  ],
  ["another file in extends", { extends: "../data/tsconfig.json" }, '"extends" must be "../../tsconfig.base.json"'],
  ["no extends", { extends: undefined }, '"extends" must be "../../tsconfig.base.json"'],
  ["another folder in include", { include: ["src", "../data/src"] }, '"include" must be ["src"]'],
  ["no include", { include: undefined }, '"include" must be ["src"]'],
  ["files", { files: ["../data/src/index.ts"] }, 'remove "files"'],
] as const) {
  test(`refuses in the tsconfig.json of a package: ${name}`, () => {
    const found = onlyProblem(ofHttp(changes));
    assert.ok(found.startsWith(`packages/http/tsconfig.json: ${message} (package settings rule)`), found);
  });
}

for (const [name, settings, message] of [
  ["paths", { compilerOptions: { paths: { "#rows": ["./packages/data/src/index.ts"] } } }, 'remove "paths"'],
  ["rootDirs", { compilerOptions: { rootDirs: ["packages/data/dist"] } }, 'remove "rootDirs"'],
  ["typeRoots", { compilerOptions: { typeRoots: ["packages/data/dist"] } }, 'remove "typeRoots"'],
  ["baseUrl", { compilerOptions: { baseUrl: "packages" } }, 'remove "baseUrl"'],
  [
    "a path in types",
    { compilerOptions: { types: ["./packages/data/dist/index.d.ts"] } },
    'remove "./packages/data/dist/index.d.ts" from "types"',
  ],
  ["extends", { extends: "./more.json" }, 'remove "extends"'],
] as const) {
  test(`refuses in the shared tsconfig.base.json: ${name}`, () => {
    const found = onlyProblem(base(settings));
    assert.ok(found.startsWith(`tsconfig.base.json: ${message} (package settings rule)`), found);
  });
}

test('accepts "types" for Node.js, and other settings in the shared file', () => {
  assert.deepEqual(problems(ofHttp({ compilerOptions: { lib: ["es2024"], types: ["node"] } })), []);
  assert.deepEqual(problems(base({ compilerOptions: { strict: true, types: [] } })), []);
});

test("refuses a missing reference and one too many", () => {
  assert.match(
    onlyProblem({ "packages/http/tsconfig.json": tsconfig(["contracts"]) }),
    /^packages\/http\/tsconfig\.json: add \{ "path": "\.\.\/kernel" \}/,
  );
  assert.match(
    onlyProblem({ "packages/http/tsconfig.json": tsconfig(["contracts", "kernel", "data"]) }),
    /^packages\/http\/tsconfig\.json: remove \{ "path": "\.\.\/data" \}/,
  );
});
