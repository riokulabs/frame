import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { checkCommitFormat, checkPullRequestTitle, formatProblems } from "./commit-format.ts";

const scopes = ["schema", "control-plane", "specs", "rfcs", "decisions", "spikes", "checks", "deps"];
const long = (length: number) => `feat: ${"x".repeat(length - 6)}`;

const accepted = [
  ...["feat", "fix", "docs", "test", "build", "ci", "refactor", "revert"].flatMap((type) => [
    `${type}: add a thing`,
    `${type}(schema): add a thing`,
  ]),
  ...["control-plane", "specs", "rfcs", "decisions", "spikes", "checks", "deps"].map(
    (scope) => `fix(${scope}): a thing`,
  ),
  long(72),
  `${long(72)} (#123)`,
  // 72 characters as a person sees them: each family is one, and is written with five code points.
  `feat: ${"\u{1F468}\u200D\u{1F469}\u200D\u{1F467}".repeat(66)}`,
  "feat!: drop a field\n\nBREAKING CHANGE: the field is gone",
  "feat(schema)!: drop a field\r\n\r\nWhy.\r\n\r\nBREAKING CHANGE: the field is gone\r\n",
  "docs: explain the word\n\nA line may speak of a BREAKING CHANGE: this one does.",
];

const refused: [message: string, expected: RegExp][] = [
  ["chore: add a thing", /type "chore".*feat, fix, docs, test, build, ci, refactor, revert/],
  ["Feat: add a thing", /type "Feat"/],
  ["feat(kitchen): add a thing", /scope "kitchen".*schema, control-plane, specs/],
  ["feat(): add a thing", /scope ""/],
  ["feat:add a thing", /type\(scope\)!: subject/],
  ["feat: ", /type\(scope\)!: subject/],
  ["", /type\(scope\)!: subject/],
  ["Merge branch 'main' into FR-000", /type\(scope\)!: subject/],
  ['Revert "feat: add a thing"', /write "revert: /],
  ["fixup! feat: add a thing", /type\(scope\)!: subject/],
  ["squash! feat: add a thing", /type\(scope\)!: subject/],
  [long(73), /73 characters.*72/],
  [`${long(73)} (#123)`, /73 characters/],
  // Git shows the lines up to the first empty one as the subject.
  [`${long(40)}\n${"y".repeat(40)}`, /81 characters/],
  ["feat!: drop a field", /has "!" but no line "BREAKING CHANGE: /],
  ["feat: drop a field\n\nBREAKING CHANGE: the field is gone", /has no "!"/],
  ["feat!: drop a field\n\nBREAKING CHANGE: ", /"BREAKING CHANGE:" needs a text/],
];

test("accepts the agreed form", () => {
  for (const message of accepted) {
    assert.deepEqual(formatProblems(message, scopes), [], message);
  }
});

test("refuses any other form, with one message that shows the line and what to write", () => {
  for (const [message, expected] of refused) {
    const problems = formatProblems(message, scopes);
    assert.equal(problems.length, 1, message);
    assert.match(problems[0] ?? "", expected);
    assert.ok(problems[0]?.includes(`"${message.split("\n\n")[0]?.replace("\n", " ")}"`), message);
  }
});

function project(context: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), "commit-format-"));
  context.after(() => rmSync(folder, { recursive: true }));
  mkdirSync(join(folder, "packages/core/schema"), { recursive: true });
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      [
        ...["-C", folder, "-c", "user.name=Ada", "-c", "user.email=ada@example.invalid", "-c", "commit.gpgsign=false"],
        ...["-c", "core.hooksPath=/dev/null", ...args],
      ],
      { stdio: "pipe" },
    );
  git("init", "--quiet", "--initial-branch=main");
  const commit = (message: string) => git("commit", "--quiet", "--allow-empty", "-m", message);
  return { folder, git, commit };
}

test("reads every commit except merges, and takes the scopes from the folders in packages", (context) => {
  const { folder, git, commit } = project(context);
  commit("feat(schema): one");
  commit("feat(kitchen): two");
  git("switch", "--quiet", "--create", "side");
  commit("fix: three");
  git("switch", "--quiet", "main");
  commit("fix: four");
  git("merge", "--quiet", "--no-ff", "side", "-m", "Merge branch 'side'");
  const { problems, note } = checkCommitFormat(folder);
  assert.equal(problems.length, 1);
  assert.match(problems[0] ?? "", /^commit [0-9a-f]{12}: "feat\(kitchen\): two"/);
  assert.equal(note, "4 commits read");

  commit("Merge branch 'side'");
  assert.equal(checkCommitFormat(folder).problems.length, 2);
});

test("reads the title of a pull request in CI, with its text for a breaking change", (context) => {
  const { folder } = project(context);
  const file = join(folder, "event.json");
  const read = (title: string, body: string | null) => {
    writeFileSync(file, JSON.stringify({ pull_request: { title, body } }));
    return checkPullRequestTitle(folder, { GITHUB_ACTIONS: "true", GITHUB_EVENT_PATH: file }).problems;
  };
  assert.deepEqual(read("feat(schema)!: drop a field", "Why.\r\n\r\nBREAKING CHANGE: it is gone"), []);
  assert.match(read("Add a thing", null).join("\n"), /^pull request title: "Add a thing"/);
  // GitHub adds the number once more when it merges.
  assert.match(read(`${long(72)} (#123)`, null).join("\n"), /79 characters/);
});

test("says that it cannot see the title outside CI", (context) => {
  const { problems, note } = checkPullRequestTitle(project(context).folder, {});
  assert.deepEqual(problems, []);
  assert.match(note, /not visible here/);
});

test("the package age step runs alone, without installed packages, and fails for another address", (context) => {
  const { folder } = project(context);
  mkdirSync(join(folder, "scripts/check/package-age"), { recursive: true });
  for (const file of ["package-age/package-age.ts", "package-age/comparison.ts", "files.ts", "result.ts"]) {
    copyFileSync(join(import.meta.dirname, "..", file), join(folder, "scripts/check", file));
  }
  writeFileSync(join(folder, "package.json"), '{ "type": "module" }');
  writeFileSync(
    join(folder, "pnpm-lock.yaml"),
    "lockfileVersion: '9.0'\n\npackages:\n\n  a@1.0.0:\n    resolution: {tarball: https://example.invalid/a.tgz}\n",
  );
  const { status, stdout } = spawnSync(process.execPath, ["scripts/check/package-age/package-age.ts"], {
    cwd: folder,
    encoding: "utf8",
  });
  assert.equal(status, 1);
  assert.match(stdout, /line 6: the package comes from an address outside the registry/);
});
