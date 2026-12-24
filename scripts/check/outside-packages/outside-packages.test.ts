import assert from "node:assert/strict";
import { test } from "node:test";
import { checkOutsidePackages } from "./outside-packages.ts";

const root = { "package.json": JSON.stringify({ devDependencies: { semver: "7.7.1" } }) };
const listed = (field: string, name = "semver") => ({
  "packages/plugins/mail/package.json": JSON.stringify({ [field]: { [name]: "7.7.1" } }),
});
const built = (text = "export {};") => ({ "packages/plugins/mail/dist/index.d.ts": text });
const src = (text: string) => ({ "packages/plugins/mail/src/a.ts": text });
const inTest = (text: string) => ({ "packages/plugins/mail/test/a.test.ts": text });
const value = 'import { satisfies } from "semver";';
const typeOnly = 'import type { SemVer } from "semver";';
const check = (...parts: Record<string, string>[]) =>
  checkOutsidePackages(Object.assign({ "packages/plugins/mail/package.json": "{}" }, root, built(), ...parts), "@kite")
    .problems;

const passes: Record<string, Record<string, string>[]> = {
  "src, in dependencies": [src(value), listed("dependencies")],
  "src, in peerDependencies": [src(value), listed("peerDependencies")],
  "a test, in dependencies": [inTest(value), listed("dependencies")],
  "a test, in devDependencies": [inTest(value), listed("devDependencies")],
  "a test, in peerDependencies": [inTest(value), listed("peerDependencies")],
  "a test, in optionalDependencies": [inTest(value), listed("optionalDependencies")],
  "a type in src, in dependencies": [
    src(typeOnly),
    listed("dependencies"),
    built('import type { SemVer } from "semver";\nexport declare const a: SemVer;'),
  ],
  "a type in src, in devDependencies, and no published type names it": [
    src(typeOnly),
    listed("devDependencies"),
    built('// Like import("semver").\nexport declare const a = "semver";'),
  ],
  "import() as a type, in devDependencies": [
    src('type A = import("semver").A;\nexport const a = (b: A) => b.c;'),
    listed("devDependencies"),
  ],
  "built-in modules": [src('import "node:fs"; import "fs/promises"; import type { A } from "node:test";')],
  "a path below a listed package": [src('import "semver/functions/satisfies";'), listed("dependencies")],
  "a path below a listed package with a scope": [src('import "@types/x/y";'), listed("dependencies", "@types/x")],
  "our own packages, own files and names with #": [src('import "@kite/data"; import "./b.ts"; import "#c";')],
  "a comment and a plain text": [src('// import "semver";\nexport const a = \'import "semver"\';')],
};

test("accepts what the package itself lists, and what is no outside package", () => {
  for (const [name, parts] of Object.entries(passes)) {
    assert.deepEqual(check(...parts), [], name);
  }
});

const missing = 'Add "semver": "7.7.1" to "dependencies" in packages/plugins/mail/package.json';
const missingInTest = 'Add "semver": "7.7.1" to "devDependencies" in packages/plugins/mail/package.json';
const fails: Record<string, [parts: Record<string, string>[], place: string, fix: string]> = {
  "src, only in the root": [[src(`export {};\n${value}`)], "packages/plugins/mail/src/a.ts:2: ", missing],
  "src, only in devDependencies": [
    [src(value), listed("devDependencies")],
    "packages/plugins/mail/src/a.ts:1: ",
    missing,
  ],
  "a file in src with test in its name, only in devDependencies": [
    [{ "packages/plugins/mail/src/latest.ts": value }, listed("devDependencies")],
    "packages/plugins/mail/src/latest.ts:1: ",
    missing,
  ],
  "src, only in optionalDependencies": [
    [src(value), listed("optionalDependencies")],
    "packages/plugins/mail/src/a.ts:1: ",
    missing,
  ],
  "a test, only in the root": [[inTest(value)], "packages/plugins/mail/test/a.test.ts:1: ", missingInTest],
  "a type in src, only in the root": [[src(typeOnly)], "packages/plugins/mail/src/a.ts:1: ", missing],
  "a type in src, in devDependencies, and a published type names it": [
    [src(typeOnly), listed("devDependencies"), built('export declare const a: import("semver").SemVer;')],
    "packages/plugins/mail/src/a.ts:1: ",
    missing,
  ],
  "a name that starts like a listed one": [
    [src('import "semver-extra";'), listed("dependencies")],
    "packages/plugins/mail/src/a.ts:1: ",
    'Add "semver-extra": "<version>" to "dependencies" in packages/plugins/mail/package.json',
  ],
  // The import itself stays when only the names in it are types.
  "types in a list, in devDependencies": [
    [src('import { type SemVer } from "semver";'), listed("devDependencies")],
    "packages/plugins/mail/src/a.ts:1: ",
    missing,
  ],
  "import() of a value, in devDependencies": [
    [src('await import("semver");'), listed("devDependencies")],
    "packages/plugins/mail/src/a.ts:1: ",
    missing,
  ],
  "a published type, with the reason": [
    [src(typeOnly), listed("devDependencies"), built(typeOnly)],
    "packages/plugins/mail/src/a.ts:1: ",
    '"devDependencies" is not enough, because the types that this package publishes name it.',
  ],
  "a way out of a listed package": [
    [src('import "semver/%2e./typescript";'), listed("dependencies")],
    "packages/plugins/mail/src/a.ts:1: ",
    'Remove the ".."',
  ],
  "a way out of our own package": [
    [src('import "@kite/contracts/../data";')],
    "packages/plugins/mail/src/a.ts:1: ",
    'Remove the ".."',
  ],
};

test("refuses what the package itself does not list, and says which line is missing", () => {
  for (const [name, [parts, place, fix]] of Object.entries(fails)) {
    const problems = check(...parts);
    assert.equal(problems.length, 1, name);
    assert.ok(problems[0]?.startsWith(place), `${name}: ${problems[0]}`);
    assert.ok(problems[0]?.includes(fix), `${name}: ${problems[0]}`);
  }
});

test("reads every form of import", () => {
  const forms = [
    'import { a } from "semver";',
    'import "semver";',
    'import type { A } from "semver";',
    'export * from "semver";',
    'await import("semver");',
    'export type A = import("semver").A;',
  ];
  for (const form of forms) {
    assert.equal(check(src(form)).length, 1, form);
  }
});

test("fails when a package is not built, because its published types are then unknown", () => {
  const files = { ...root, ...listed("dependencies"), ...src(value) };
  assert.deepEqual(checkOutsidePackages(files, "@kite").problems, [
    "packages/plugins/mail/dist has no types, so nobody can tell what this package publishes. Run: node --run build",
  ]);
});

const inPackage = (folder: string, name: string, field = "dependencies") => {
  const files = {
    ...root,
    [`${folder}/package.json`]: JSON.stringify({ [field]: { [name]: "1.0.0" } }),
    [`${folder}/dist/index.d.ts`]: "export {};",
    [`${folder}/${field === "dependencies" ? "src/a.ts" : "test/a.test.ts"}`]: `import "${name}";`,
  };
  return checkOutsidePackages(files, "@kite").problems;
};

test("a package of core or public may use only what the table names for it", () => {
  assert.deepEqual(inPackage("packages/core/kernel", "semver"), []);
  assert.deepEqual(inPackage("packages/public/testing", "semver"), []);
  assert.deepEqual(inPackage("packages/core/mail", "nodemailer"), []);
  for (const folder of ["packages/core/http", "packages/core/runtime", "packages/public/testing"]) {
    assert.match(inPackage(folder, "nodemailer")[0] ?? "", /\(outside table rule\)/, folder);
  }
  assert.deepEqual(inPackage("packages/core/kernel", "@types/node", "devDependencies"), []);
  for (const folder of ["packages/core/data", "packages/public/sdk"]) {
    for (const field of ["dependencies", "devDependencies"]) {
      const found = inPackage(folder, "semver", field);
      assert.equal(found.length, 2, found.join("\n"));
      assert.ok(
        found[0]?.startsWith(`${folder}/package.json, ${field}: ${folder} may not use "semver" (outside table rule)`),
      );
      assert.match(found[1] ?? "", /a(?:\.test)?\.ts:1: .* may not use "semver" \(outside table rule\)/);
    }
  }
  assert.deepEqual(inPackage("packages/plugins/mail", "nodemailer"), []);
});

test("no package but database may use a database driver or Kysely, and database only those that the table names", () => {
  for (const name of ["pg", "pg-pool", "mysql2", "mariadb", "better-sqlite3", "kysely"]) {
    for (const folder of [
      ...["packages/plugins/mail", "packages/capabilities/notify", "apps/shop", "packages/core/data"],
      // The name alone gives no right.
      ...["packages/plugins/database", "packages/capabilities/database", "apps/database"],
    ]) {
      assert.match(
        inPackage(folder, name)[1] ?? "",
        /a\.ts:1: .* \((?:driver|outside table) rule\)/,
        `${folder}: ${name}`,
      );
    }
  }
  for (const name of ["kysely", "pg", "mariadb"]) {
    assert.deepEqual(inPackage("packages/core/database", name), []);
  }
  assert.deepEqual(inPackage("packages/core/database", "@types/pg", "devDependencies"), []);
  assert.match(inPackage("packages/core/database", "mysql2")[0] ?? "", /\(outside table rule\)/);
  const asType = check(src('import type { Kysely } from "kysely";'), listed("devDependencies", "kysely"));
  assert.equal(asType.length, 2, asType.join("\n"));
  assert.match(asType[0] ?? "", /^packages\/plugins\/mail\/package\.json, devDependencies: .*"kysely" \(driver rule\)/);
  assert.match(asType[1] ?? "", /^packages\/plugins\/mail\/src\/a\.ts:1: .*"kysely" \(driver rule\)/);
  const sqlite = (folder: string) =>
    checkOutsidePackages(
      { ...root, [`${folder}/dist/index.d.ts`]: "export {};", [`${folder}/src/a.ts`]: 'import "node:sqlite";' },
      "@kite",
    ).problems;
  assert.match(
    sqlite("packages/plugins/mail").join("\n"),
    /^packages\/plugins\/mail\/src\/a\.ts:1: .*"node:sqlite" \(driver rule\)/,
  );
  assert.deepEqual(sqlite("packages/core/database"), []);
});
