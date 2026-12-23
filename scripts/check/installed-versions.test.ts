import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type TestContext, test } from "node:test";
import { checkInstalledVersions } from "./installed-versions.ts";

const packages = (version: string, hash: string) =>
  `lockfileVersion: '9.0'\n\npackages:\n\n  a@${version}:\n    resolution: {integrity: sha512-${hash}==}\n`;
// pnpm names itself in a document of its own, and leaves that out of its record.
const lockFile = `---\nlockfileVersion: '9.0'\n\n---\n${packages("1.0.0", "AAAA")}`;

function problems(context: TestContext, files: Record<string, string>): string[] {
  const folder = mkdtempSync(join(tmpdir(), "installed-versions-"));
  context.after(() => rmSync(folder, { recursive: true }));
  for (const [file, text] of Object.entries({ "pnpm-lock.yaml": lockFile, ...files })) {
    mkdirSync(dirname(join(folder, file)), { recursive: true });
    writeFileSync(join(folder, file), text);
  }
  return checkInstalledVersions(folder).problems;
}

test("what is installed has to be what the lock file says", (context) => {
  const record = "node_modules/.pnpm/lock.yaml";
  assert.deepEqual(problems(context, { [record]: packages("1.0.0", "AAAA") }), []);
  const differs = [
    "node_modules: what is installed is not what pnpm-lock.yaml says. Run the install command from the README.",
  ];
  assert.deepEqual(problems(context, { [record]: packages("1.0.0", "BBBB") }), differs, "same version, other content");
  assert.deepEqual(problems(context, { [record]: packages("1.0.1", "AAAA") }), differs, "other version");
});

test("packages that pnpm did not install are refused", (context) => {
  assert.deepEqual(problems(context, { "node_modules/a/index.js": "" }), [
    "node_modules: pnpm did not install this, so nobody knows what it is. Delete the folder and run the install command " +
      "from the README.",
  ]);
});

test("without any packages there is nothing to refuse", (context) => {
  assert.deepEqual(problems(context, {}), []);
});
