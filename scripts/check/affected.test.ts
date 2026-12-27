// A test that is left out at a pull request by mistake is noticed only in the merge queue, where it stops everybody.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { mayChangeChecks, testsToRun } from "./affected.ts";

const manifest = (name: string, ...dependencies: readonly string[]) =>
  JSON.stringify({
    name: `@kite/${name}`,
    dependencies: Object.fromEntries(dependencies.map((one) => [`@kite/${one}`, "workspace:*"])),
  });
/** `app` is built on `data`. The tests of `text` start an app, and those of `kit` copy the folder of `text`. */
const files = {
  "packages/core/data/package.json": manifest("data"),
  "packages/core/data/test/data.test.ts": "",
  "packages/core/app/package.json": manifest("app", "data"),
  "packages/core/app/test/app.test.ts": "",
  "packages/core/text/package.json": manifest("text"),
  "packages/core/text/test/text.test.ts": 'import "@kite/app";',
  "packages/public/kit/package.json": manifest("kit"),
  "packages/public/kit/test/kit.test.ts": 'copy("../../core/text")',
  "tests/whole.test.ts": "",
};
const tests = Object.keys(files).filter((file) => file.endsWith(".test.ts"));
const [data, app, text, kit, whole] = ["data", "app", "text", "kit", "whole"].map((name) =>
  tests.find((file) => file.endsWith(`/${name}.test.ts`)),
);

test("a change runs each test that it can break, text runs none, and what nobody knows runs all", (t) => {
  const root = mkdtempSync(join(tmpdir(), "affected-"));
  t.after(() => rmSync(root, { recursive: true }));
  const git = (...args: readonly string[]) =>
    execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@example.com", ...args], {
      cwd: root,
      encoding: "utf8",
    });
  const commit = (changed: Readonly<Record<string, string>>) => {
    for (const [file, content] of Object.entries(changed)) {
      mkdirSync(join(root, dirname(file)), { recursive: true });
      writeFileSync(join(root, file), content);
    }
    git("add", "--all");
    git("commit", "--quiet", "--allow-empty", "--message", "docs: a");
    return git("rev-parse", "HEAD").trim();
  };
  git("init", "--quiet");
  const first = commit(files);
  const page = "docs/rfcs/0001-a.md";
  for (const [changed, inPullRequest, inQueue] of [
    [["packages/core/data/src/a.ts"], [data, app, text, whole], tests],
    [["packages/core/app/src/a.ts", page], [app, text, whole], tests],
    [["packages/core/text/README.md"], [text, kit, whole], tests],
    [["packages/core/data/test/support/a.ts"], [data], tests],
    [["tests/whole.test.ts"], [whole], tests],
    [["tests/support/a.ts"], tests, tests],
    [["docs/guides/first-app.md"], tests, tests],
    [["new-folder/a"], tests, tests],
    [["docs/rfcs/a.json"], tests, tests],
    [[], tests, tests],
    [[page, "README.md"], [], []],
  ] as const) {
    git("reset", "--quiet", "--hard", first);
    commit(Object.fromEntries(changed.map((file) => [file, "// changed"])));
    const run = (more: object) => testsToRun(root, tests, { COMPARED_WITH: first, ...more });
    assert.deepEqual(run({ ONLY_AFFECTED: "true" }), inPullRequest, changed.join());
    assert.deepEqual(run({ ONLY_AFFECTED: "false" }), inQueue, changed.join());
    const proves = (only: string) => mayChangeChecks(root, { COMPARED_WITH: first, ONLY_AFFECTED: only });
    assert.deepEqual([proves("true"), proves("false")], [changed.join() === "new-folder/a", true], changed.join());
  }
  for (const unknown of [{}, { COMPARED_WITH: "" }, { COMPARED_WITH: "0".repeat(40) }]) {
    assert.deepEqual(testsToRun(root, tests, { ...unknown, ONLY_AFFECTED: "true" }), tests);
  }
});
