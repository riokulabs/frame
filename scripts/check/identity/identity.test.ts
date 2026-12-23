import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type TestContext, test } from "node:test";
import { checkIdentity } from "./identity.ts";

const before = { product: "Blue Kite", scope: "@kite", command: "kite-run" };
const files = {
  "identity.json": JSON.stringify(before),
  "README.md": "# Blue Kite\n\nStart it with `kite-run`. Blue Kites are something else, and so is kite-runner.\n",
  "package.json": '{\n  "name": "@kite/root"\n}\n',
  "packages/core/tail/package.json": '{\n  "name": "@kite/tail"\n}\n',
};

function repository(context: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), "identity-"));
  context.after(() => rmSync(folder, { recursive: true }));
  const git = (...args: string[]) => execFileSync("git", ["-C", folder, ...args], { stdio: "pipe" });
  const write = (file: string, text: string) => {
    mkdirSync(dirname(join(folder, file)), { recursive: true });
    writeFileSync(join(folder, file), text);
  };
  const commit = () => {
    git("add", "--all");
    git(
      ...["-c", "user.name=Ada", "-c", "user.email=ada", "-c", "commit.gpgsign=false"],
      ...["-c", "core.hooksPath=/dev/null", "commit", "--quiet", "-m", "change"],
    );
  };
  git("init", "--quiet");
  for (const [file, text] of Object.entries(files)) {
    write(file, text);
  }
  commit();
  return {
    folder,
    write,
    commit,
    rename: (to: object) => write("identity.json", JSON.stringify({ ...before, ...to })),
  };
}

const places = (folder: string) => checkIdentity(folder).problems.map((problem) => problem.split(" ")[0]);

test("accepts files that show the names of identity.json", (context) => {
  assert.deepEqual(checkIdentity(repository(context).folder).problems, []);
});

test("lists every place that shows the old product name", (context) => {
  const { folder, rename } = repository(context);
  rename({ product: "Red Kite" });
  assert.deepEqual([...new Set(places(folder))], ["README.md:1:"]);
});

test("lists every place that shows the old scope", (context) => {
  const { folder, rename } = repository(context);
  rename({ scope: "@wind" });
  assert.deepEqual([...new Set(places(folder))].sort(), ["package.json:2:", "packages/core/tail/package.json:2:"]);
});

test("lists every place that shows the old command", (context) => {
  const { folder, rename } = repository(context);
  rename({ command: "wind-run" });
  assert.deepEqual(places(folder), ["README.md:3:"]);
});

test("still finds the old name after the change is committed", (context) => {
  const { folder, rename, commit } = repository(context);
  rename({ command: "wind-run" });
  commit();
  assert.deepEqual(places(folder), ["README.md:3:"]);
});

test("accepts a new name that contains the old one, and finds an old one that contains the new one", (context) => {
  const { folder, rename, write } = repository(context);
  rename({ product: "Blue Kite Two" });
  write("README.md", "# Blue Kite Two\n");
  assert.deepEqual(places(folder), []);
  rename({ product: "Blue" });
  assert.deepEqual([...new Set(places(folder))], ["README.md:1:"]);
});

test("refuses a package whose name does not follow its folder", (context) => {
  const { folder, write } = repository(context);
  write("packages/core/tail/package.json", '{\n  "name": "@other/tail"\n}\n');
  assert.deepEqual(places(folder), ["packages/core/tail/package.json:2:"]);
});

test("refuses an incomplete identity.json", (context) => {
  const { folder, write } = repository(context);
  write("identity.json", '{ "product": "Blue Kite" }');
  assert.match(checkIdentity(folder).problems.join("\n"), /identity\.json: "scope" is missing/);
});

test("says what to do when identity.json is gone", (context) => {
  const { folder } = repository(context);
  unlinkSync(join(folder, "identity.json"));
  assert.deepEqual(checkIdentity(folder).problems, [
    "identity.json is missing. Bring it back: git restore --source=HEAD identity.json",
  ]);
});
