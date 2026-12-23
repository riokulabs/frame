import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { checkAges, checkSettings, lockedPackages } from "./package-age.ts";

const lock = `lockfileVersion: '9.0'

settings:
  autoInstallPeers: true

importers:

  .:
    devDependencies:
      parent:
        specifier: 1.0.0
        version: 1.0.0

packages:

  '@scoped/child@2.1.0-beta.1':
    resolution: {integrity: sha512-aaa==}
    cpu: [x64]

  parent@1.0.0:
    resolution: {integrity: sha512-bbb==}

snapshots:

  '@scoped/child@2.1.0-beta.1': {}

  parent@1.0.0:
    dependencies:
      '@scoped/child': 2.1.0-beta.1
`;

const now = Date.parse("2026-06-15T12:00:00Z");
const dates: Record<string, Record<string, string>> = {
  parent: { "1.0.0": "2026-01-01T00:00:00Z" },
  "@scoped/child": { "2.1.0-beta.1": "2026-06-08T12:00:00Z" },
};
const publishedDates = async (name: string) => dates[name] ?? {};

test("reads every package in the lock file, also one that only another package needs", () => {
  assert.deepEqual(lockedPackages(lock), [
    { name: "@scoped/child", version: "2.1.0-beta.1" },
    { name: "parent", version: "1.0.0" },
  ]);
});

test("reads every document of the lock file", () => {
  const first = "lockfileVersion: '9.0'\n\npackages:\n\n  tool@3.0.0:\n    resolution: {integrity: sha512-ccc==}\n";
  assert.deepEqual(lockedPackages(`---\n${first}\n---\n${lock}`)[0], {
    name: "tool",
    version: "3.0.0",
  });
});

test("accepts a version that is exactly 7 days old", async () => {
  assert.deepEqual(await checkAges(lockedPackages(lock), now, publishedDates), []);
});

test("refuses a version that is one second too young, and names it", async () => {
  assert.deepEqual(await checkAges(lockedPackages(lock), now - 1000, publishedDates), [
    "@scoped/child@2.1.0-beta.1 was published on 2026-06-08T12:00:00.000Z, less than 7 days ago. " +
      "Use an older version, or wait until 2026-06-15T12:00:00.000Z.",
  ]);
});

test("fails when a publishing date is missing", async () => {
  const problems = await checkAges([{ name: "parent", version: "9.9.9" }], now, publishedDates);
  assert.match(problems.join("\n"), /parent@9\.9\.9: the registry gives no publishing date/);
});

test("fails when the registry cannot be reached", async () => {
  const problems = await checkAges([{ name: "parent", version: "1.0.0" }], now, async () => {
    throw new Error("no network");
  });
  assert.match(problems.join("\n"), /parent: cannot read the publishing dates \(no network\)/);
});

test("refuses a lock file it does not understand", () => {
  assert.throws(() => lockedPackages(""), /no packages/);
  assert.throws(() => lockedPackages(lock.replace("'9.0'", "'10.0'")), /lockfileVersion/);
  assert.throws(() => lockedPackages(lock.replace("  parent@1.0.0:\n    res", "  ? odd\n    res")), /line 20/);
});

test("refuses a package that does not come from the registry", () => {
  const url = lock.replace("  parent@1.0.0:\n    res", "  parent@https://example.invalid/p.tgz:\n    res");
  assert.throws(() => lockedPackages(url), /line 20.*registry/);
  const tarball = lock.replace(
    "{integrity: sha512-bbb==}",
    "{integrity: sha512-bbb==, tarball: https://example.invalid/p.tgz}",
  );
  assert.throws(() => lockedPackages(tarball), /line 21.*registry/);
});

const workspace = "minimumReleaseAge: 10080\nminimumReleaseAgeStrict: true\nignoreScripts: true\n";
const npmrc = "min-release-age=7\nignore-scripts=true\n";

test("accepts the settings of this repository", () => {
  assert.deepEqual(checkSettings(workspace, npmrc), []);
});

test("refuses weaker settings", () => {
  assert.equal(checkSettings(workspace.replace("10080", "60"), npmrc).length, 1);
  assert.equal(checkSettings(workspace.replace("ignoreScripts: true\n", ""), npmrc).length, 1);
  assert.equal(checkSettings(`${workspace}minimumReleaseAgeExclude:\n  - parent\n`, npmrc).length, 1);
  assert.equal(checkSettings(`${workspace}trustLockfile: true\n`, npmrc).length, 1);
  assert.equal(checkSettings(workspace, "").length, 2);
  assert.equal(checkSettings(workspace, `${npmrc}ignore-scripts=false\n`).length, 1);
  assert.equal(checkSettings(workspace, `${npmrc}min-release-age = 0\n`).length, 1);
});

test("accepts comments and empty lines in .npmrc", () => {
  assert.deepEqual(checkSettings(workspace, `# why\n\n${npmrc}`), []);
});

// The same key, in the four ways that mean the same in YAML.
const spellings = (key: string) => [`${key}:`, `"${key}":`, `'${key}':`, `${key} :`];

for (const key of spellings("registries")) {
  test(`refuses another registry in pnpm-workspace.yaml: ${key}`, () => {
    const problems = checkSettings(`${workspace}${key}\n  default: https://example.invalid/\n`, npmrc);
    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? "", /^pnpm-workspace\.yaml:4: remove /);
  });
}

for (const setting of ["trustLockfile", "minimumReleaseAgeExclude", "minimumReleaseAge", "configDependencies"]) {
  for (const key of spellings(setting).slice(1)) {
    test(`refuses a setting that is written differently: ${key}`, () => {
      assert.match(checkSettings(`${workspace}${key} 0\n`, npmrc).join("\n"), /^pnpm-workspace\.yaml:4: remove /);
    });
  }
}

test("refuses a second, lower age, and a line hidden behind another kind of line break", () => {
  assert.equal(checkSettings(`${workspace}minimumReleaseAge: 0\n`, npmrc).length, 1);
  assert.equal(checkSettings(`${workspace}# why\rtrustLockfile: true\n`, npmrc).length, 1);
  assert.equal(checkSettings(workspace, `${npmrc}# why\rignore-scripts=false\n`).length, 1);
});

for (const key of spellings("tarball")) {
  test(`refuses another address in the lock file: ${key}`, () => {
    const inline = lock.replace("sha512-bbb==}", `sha512-bbb==, ${key} https://example.invalid/p.tgz}`);
    assert.throws(() => lockedPackages(inline), /line 21/);
    const block = lock.replace(
      "    resolution: {integrity: sha512-bbb==}",
      `    resolution:\n      integrity: sha512-bbb==\n      ${key} https://example.invalid/p.tgz`,
    );
    assert.throws(() => lockedPackages(block), /line 21/);
  });
}

for (const key of spellings("packages").slice(1)) {
  test(`refuses a part of the lock file that is written differently: ${key}`, () => {
    assert.throws(() => lockedPackages(lock.replace("\npackages:", `\n${key}`)), /line 14/);
  });
}

for (const key of spellings("resolution").slice(1)) {
  test(`refuses a package line that is written differently: ${key}`, () => {
    assert.throws(() => lockedPackages(lock.replace("    resolution:", `    ${key}`)), /line 17/);
  });
}

test("refuses a package that only the snapshots part names, or that brings its own address there", () => {
  assert.throws(
    () => lockedPackages(`${lock}\n  hidden@1.0.0: {}\n`),
    /line 31: hidden@1\.0\.0 is not in the packages part/,
  );
  assert.throws(() => lockedPackages(`${lock}    resolution: {integrity: sha512-ccc==}\n`), /line 30/);
});

test("refuses a dependency that is not a version from the registry", () => {
  for (const version of ["https://example.invalid/p.tgz", "file:p.tgz", "link:../../outside"]) {
    assert.throws(
      () => lockedPackages(lock.replace("        version: 1.0.0", `        version: ${version}`)),
      /line 12/,
    );
  }
  assert.throws(
    () => lockedPackages(lock.replace("child': 2.1.0-beta.1", "child': https://example.invalid/p.tgz")),
    /line 29/,
  );
});

test("refuses parts and line breaks that pnpm does not write here", () => {
  assert.throws(() => lockedPackages(`${lock}\npnpmfileChecksum: sha256-ddd=\n`), /line 31/);
  assert.throws(() => lockedPackages(`${lock}\npackages: &again\n`), /line 31/);
  assert.throws(() => lockedPackages(lock.replace("cpu: [x64]", "cpu: [x64]\r    hasBin: true")), /line break/);
  assert.throws(() => lockedPackages(lock.replace("cpu: [x64]", "deprecated: 'open")), /line 18/);
});

test("reads all that pnpm writes for ordinary packages", () => {
  const ordinary = `lockfileVersion: '9.0'

settings:
  autoInstallPeers: true
  excludeLinksFromLockfile: false

importers:

  .:
    dependencies:
      '@scope/own':
        specifier: workspace:*
        version: link:packages/core/own
      view:
        specifier: ^19.0.0 || ^20.0.0
        version: 19.1.0(core@19.1.0)

  packages/core/own: {}

  packages/plugins/mail:
    dependencies:
      '@scope/own':
        specifier: workspace:*
        version: link:../../core/own

  apps/shop:
    dependencies:
      '@scope/own':
        specifier: workspace:*
        version: link:../../packages/core/own

packages:

  '@types/core@19.0.1':
    resolution: {integrity: sha512-a/b+c==}
    engines: {node: ^18.0.0 || >=20.0.0, npm: '>=6'}
    cpu: [x64, arm64]
    os: ['!win32']
    libc: [glibc]
    hasBin: true

  core@19.1.0:
    resolution: {integrity: sha1-abc=}
    engines: {'0': node >= 0.6.0}
    deprecated: 'It''s old: use something else'
    bundledDependencies:
      - inner

  view@19.1.0:
    resolution: {integrity: sha512-ddd==}
    deprecated: |-
      Two lines, and the second one looks like a part:

      packages:
        hidden@1.0.0:
    peerDependencies:
      '@types/core': '*'
      core: ^19.1.0
    peerDependenciesMeta:
      '@types/core':
        optional: true

snapshots:

  '@types/core@19.0.1': {}

  core@19.1.0: {}

  view@19.1.0(@types/core@19.0.1(core@19.1.0))(core@19.1.0):
    dependencies:
      core: 19.1.0
      core-cjs: core@19.1.0
    optionalDependencies:
      '@types/core': 19.0.1(core@19.1.0)
    transitivePeerDependencies:
      - supports-color
    optional: true
`;
  assert.deepEqual(lockedPackages(ordinary), [
    { name: "@types/core", version: "19.0.1" },
    { name: "core", version: "19.1.0" },
    { name: "view", version: "19.1.0" },
  ]);
});

test("accepts the files of this repository", () => {
  const read = (file: string) => readFileSync(join(import.meta.dirname, "../../..", file), "utf8");
  assert.deepEqual(checkSettings(read("pnpm-workspace.yaml"), read(".npmrc")), []);
  assert.ok(lockedPackages(read("pnpm-lock.yaml")).some(({ name }) => name === "typescript"));
});
