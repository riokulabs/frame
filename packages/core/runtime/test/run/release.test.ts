// Which release the log of an app names (RFC 30 rule 7).
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { releaseOf } from "../../src/run/release.ts";
import { appWith } from "../support/example-app.ts";

const files = { "app.config.json": {} };
const unknown = {
  release: "unknown",
  warning: {
    code: "app.release_missing",
    message: 'The app does not say which release it is, so its log says "unknown".',
    where: ["package.json"],
    fix: 'write a "version" in the package.json of the app: 1 to 64 letters, digits, ".", "+" and "-".',
  },
};

test("RFC 30 rule 7: the release is the version in the package.json of the app", async () => {
  for (const version of ["2027.1.3", "1.0.0-rc.1+build-7", "v", "9".repeat(64)]) {
    const app = await appWith({ ...files, "package.json": { version } });
    assert.deepEqual(await releaseOf(app, "production"), { release: version });
  }
});

test("RFC 30 rule 7: without a version that fits it is unknown, and only in production a warning says so", async () => {
  const wrong = ["", "9".repeat(65), "1.0 beta", "1.0.0\n", "ana@example.com", 7, null];
  const apps = await Promise.all([
    appWith(files),
    appWith({ ...files, "package.json": "{" }),
    appWith({ ...files, "package.json": { type: "module" } }),
    ...wrong.map((version) => appWith({ ...files, "package.json": { version } })),
  ]);
  for (const app of apps) {
    assert.deepEqual(await releaseOf(app, "production"), unknown);
    assert.deepEqual(await releaseOf(app, "development"), { release: "unknown" });
  }
});

test("RFC 30 rule 7: the version of a folder above does not count", async () => {
  const above = await appWith({ ...files, "package.json": { version: "2027.1.3" } });
  const app = join(above, "app");
  mkdirSync(app);
  writeFileSync(join(app, "app.config.json"), "{}");
  assert.deepEqual(await releaseOf(app, "production"), unknown);
});
