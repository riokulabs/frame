import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { changedExamples, filesOfExample } from "../trials/support/app.ts";

test("(S) S-076.2 a kept database takes no private file of whoever makes a release along", (t) => {
  const root = mkdtempSync(join(tmpdir(), "private-files-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: readonly string[]) =>
    execFileSync("git", ["-C", root, "-c", "user.name=a", "-c", "user.email=a@example.com", ...args], {
      stdio: "ignore",
    });
  const write = (file: string, content: string) => writeFileSync(join(root, "examples/shop", file), content);
  mkdirSync(join(root, "examples/shop/routes"), { recursive: true });
  git("init");
  write(".gitignore", ".env*\n");
  write("routes/a.ts", "export {};\n");
  git("add", "--all");
  git("commit", "--message=first");
  for (const file of [".env", ".env.ana", ".env.production", "debug.log"]) {
    write(file, "a secret");
  }
  assert.deepEqual(filesOfExample(root, "examples/shop"), [".gitignore", "routes/a.ts"]);
  write("routes/a.ts", "const password = 'a secret';\n");
  assert.match(changedExamples(root), /^M examples\/shop\/routes\/a\.ts$/mu);
});
