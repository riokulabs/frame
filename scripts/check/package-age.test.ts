import assert from "node:assert/strict";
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
