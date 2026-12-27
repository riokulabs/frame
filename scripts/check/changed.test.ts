import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { isOnlyText } from "./changed.ts";

test("only text runs no database, and code, a guide or something that nobody knows runs all", (t) => {
  const root = mkdtempSync(join(tmpdir(), "changed-"));
  t.after(() => rmSync(root, { recursive: true }));
  const git = (...args: readonly string[]) =>
    execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@example.com", ...args], {
      cwd: root,
      encoding: "utf8",
    });
  git("init", "--quiet");
  const commit = (...files: readonly string[]) => {
    for (const file of files) {
      mkdirSync(join(root, dirname(file)), { recursive: true });
      writeFileSync(join(root, file), String(Math.random()));
    }
    git("add", "--all");
    git("commit", "--quiet", "--allow-empty", "--message", "docs: a");
    return git("rev-parse", "HEAD").trim();
  };
  let before = commit("packages/a.ts");
  for (const [files, expected] of [
    [["docs/rfcs/0001-a.md", "README.md", ".github/pull_request_template.md"], true],
    [["docs/rfcs/0001-a.md", "packages/a.ts"], false],
    [["docs/guides/first-app.md"], false],
    [["packages/public/sdk/README.md"], false],
    [["new-folder/file"], false],
    [[], false],
  ] as const) {
    const after = commit(...files);
    assert.equal(isOnlyText(root, before), expected, files.join());
    before = after;
  }
  for (const unknown of [undefined, "", "0".repeat(40)]) {
    assert.equal(isOnlyText(root, unknown), false, unknown);
  }
});
