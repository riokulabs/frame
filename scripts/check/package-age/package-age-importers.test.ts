import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkImporters, checkPackageAge } from "./package-age.ts";

/** A lock file in which `place` lists the package `name`. The version stands in line 11. */
const lock = (place: string, name: string, version: string) => `lockfileVersion: '9.0'

importers:

  packages/core/data: {}

  ${place}:
    dependencies:
      ${name}:
        specifier: 1.0.0
        version: ${version}

packages:

  kysely@0.29.9:
    resolution: {integrity: sha512-aaa==}
`;

for (const [place, link, target] of [
  [".", "link:../x", "../x"],
  [".", "link:../../a/x", "../../a/x"],
  ["packages/plugins/mail", "link:../../scripts/x", "packages/scripts/x"],
  ["packages/core/kernel", "link:../missing", "packages/core/missing"],
] as const) {
  test(`refuses a link to what is none of our packages: ${link} from ${place}`, () => {
    assert.deepEqual(checkImporters(lock(place, "'@kite/x'", link)), [
      `pnpm-lock.yaml, line 11: "@kite/x" of ${place} leads to ${target}, which is none of our packages. Remove it.`,
    ]);
  });
}

for (const [place, name, version, message] of [
  [".", "db", "kysely@0.29.9", '"db" of . is really the package "kysely"'],
  [
    "packages/plugins/mail",
    "'@a/db'",
    "'@b/pg@8.0.0(kysely@0.29.9)'",
    '"@a/db" of packages/plugins/mail is really the package "@b/pg"',
  ],
] as const) {
  test(`refuses a package under another name: ${name} from ${place}`, () => {
    assert.deepEqual(checkImporters(lock(place, name, version)), [
      `pnpm-lock.yaml, line 11: ${message}. List it under its own name.`,
    ]);
  });
}

for (const place of ["../x", "packages/core/..", "scripts/x"]) {
  test(`refuses packages for a folder that is none of our packages: ${place}`, () => {
    assert.deepEqual(checkImporters(lock(place, "kysely", "0.29.9")), [
      `pnpm-lock.yaml, line 7: ${place} is none of our packages. Remove it.`,
    ]);
  });
}

test("accepts links between our packages, versions, and other names inside an outside package", () => {
  for (const [place, version] of [
    [".", "link:packages/core/data"],
    ["packages/core/kernel", "link:../data"],
    ["packages/plugins/mail", "link:../../core/data"],
    ["apps/shop", "link:../../packages/core/data"],
    ["apps/shop/plugins/mail", "19.1.0"],
    ["packages/core/kernel", "19.1.0(kysely@0.29.9)"],
  ] as const) {
    assert.deepEqual(checkImporters(lock(place, "'@kite/x'", version)), [], `${place}: ${version}`);
  }
  const inside = "\nsnapshots:\n\n  parent@1.0.0:\n    dependencies:\n      kysely-cjs: kysely@0.29.9\n";
  assert.deepEqual(checkImporters(lock(".", "kysely", "0.29.9") + inside), []);
  assert.deepEqual(checkImporters(readFileSync(join(import.meta.dirname, "../../../pnpm-lock.yaml"), "utf8")), []);
});

test("the check of the lock file reports it, before anything is looked up or installed", async () => {
  const folder = mkdtempSync(join(tmpdir(), "importers-"));
  try {
    writeFileSync(join(folder, "pnpm-lock.yaml"), lock(".", "db", "kysely@0.29.9"));
    const { problems } = await checkPackageAge(folder);
    assert.match(problems.join("\n"), /^pnpm-lock\.yaml, line 11: "db" of \. is really the package "kysely"/u);
  } finally {
    rmSync(folder, { recursive: true });
  }
});
