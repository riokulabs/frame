// Holds what each workflow listens to and what it may do. A change here is a change of who can do what in this repository.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, matchesGlob } from "node:path";
import { test } from "node:test";
import { readLabels } from "../../triage/labels.ts";
import { packagesOnDisk } from "../packages.ts";

const root = join(import.meta.dirname, "../../..");
const folder = join(root, ".github/workflows");
const read = (file: string) => readFileSync(join(folder, file), "utf8").replace(/^ *#.*\n/gmu, "");
const files = readdirSync(folder);
const eventsIn = (text: string) => /^on:\n((?: .*\n)+)/mu.exec(text)?.[1]?.replace(/^ {2}/gmu, "");
const rightsIn = (text: string) =>
  [...text.matchAll(/^( *)permissions:(.*)\n((?:\1 +.*\n)*)/gmu)].map(([, , own = "", more = ""]) =>
    `${own} ${more}`.trim().replace(/\s*\n\s*/gu, ", "),
  );
const report = `workflow_dispatch:
  inputs:
    report:
      description: Only print what it would change
      type: boolean
      default: true
`;

const known: Record<string, [events: string, rights: string[]]> = {
  "pull-request.yml": [
    "pull_request:\n  types: [opened, edited, reopened, synchronize, closed]\nmerge_group:\n  types: [checks_requested]\n",
    ["{}", "contents: read, issues: read, pull-requests: read"],
  ],
  "pull-request-labels.yml": [
    "workflow_run:\n  workflows: [Pull request]\n  types: [completed]\npush:\n  branches: [main]\n",
    ["{}", "contents: read, issues: write, pull-requests: write"],
  ],
  "issues.yml": [
    `issues:\n  types: [opened, edited, reopened, closed, labeled, unlabeled]\nissue_comment:\n  types: [created]\nschedule:\n  - cron: "23 4 * * *"\n${report}`,
    ["{}", "contents: read, issues: write, pull-requests: read"],
  ],
  "labels.yml": [
    `push:\n  branches: [main]\n  paths: [.github/labels.yml]\n${report}`,
    ["{}", "contents: read, issues: write"],
  ],
  "night.yml": ['schedule:\n  - cron: "11 3 * * *"\nworkflow_dispatch:\n', ["{}", "contents: read", "contents: read"]],
  "stale.yml": ['schedule:\n  - cron: "47 4 * * *"\n', ["{}", "issues: write"]],
};

test("(S) each workflow has these events and these rights", () => {
  for (const [file, [events, rights]] of Object.entries(known)) {
    const text = read(file);
    assert.deepEqual([eventsIn(text), rightsIn(text)], [events, rights], file);
  }
  // The two others have tests of their own, and may write nothing.
  assert.deepEqual(files.filter((file) => !Object.hasOwn(known, file)).sort(), ["ci.yml", "reviews.yml"]);
  assert.doesNotMatch(read("ci.yml") + read("reviews.yml"), /: write/);
});

test("(S) what may write takes no code from a pull request", () => {
  const main = `      - name: Fetch main
        env:
          TOKEN: \${{ github.token }}
        shell: bash
        run: |
          curl --fail --silent --show-error --location --retry 3 --header "Authorization: Bearer $TOKEN" \\
            "$GITHUB_API_URL/repos/$GITHUB_REPOSITORY/tarball/$GITHUB_WORKFLOW_SHA" | tar --extract --gzip --strip-components=1
`;
  const writing = files.filter((file) => read(file).includes(": write"));
  assert.equal(writing.length, 4);
  for (const file of writing) {
    const text = read(file);
    assert.doesNotMatch(
      text,
      /actions\/checkout|pull_request_target|^ {2}pull_request:|secrets\.|download-artifact/mu,
      file,
    );
    // It fetches main as it stands, before it runs a script, and nothing else.
    const commands = [...text.replace(main, "").matchAll(/^ +(?:- )?run: (.*)$/gmu)].map(([, command]) => command);
    assert.equal(text.includes(main), file !== "stale.yml", file);
    assert.ok(commands.length <= 1 && commands.every((one) => one?.startsWith("node scripts/triage/triage.ts ")), file);
  }
});

test("(S) no text from outside is part of a command, and each action is fixed to a commit", () => {
  for (const file of files) {
    const text = read(file);
    const runs = [...text.matchAll(/^( *)(?:- )?run: .*\n(?:\1 {2,}.*\n)*/gmu)].map(([one]) => one);
    assert.ok(file === "stale.yml" || runs.length > 0, file);
    assert.doesNotMatch(runs.join(""), /\$\{\{/, file);
    for (const [, action] of text.matchAll(/^ +(?:- )?uses: (.+)$/gmu)) {
      assert.match(action ?? "", /^actions\/[a-z-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/, file);
    }
  }
  // The event is named only where an expression is a value.
  const labels = read("pull-request-labels.yml");
  assert.deepEqual(
    new Set(labels.match(/github\.event\.[\w.]+/gu)),
    new Set([
      ...["github.event.workflow_run.head_repository.full_name", "github.event.workflow_run.head_branch"],
      "github.event.workflow_run.event",
    ]),
  );
});

test("only an issue that waits for an answer is closed for its age, after a reminder", () => {
  const text = read("stale.yml");
  for (const line of [
    ...["any-of-issue-labels: needs info,needs reproduction", "stale-issue-label: stale", "operations-per-run: 60"],
    ...["days-before-issue-stale: 14", "days-before-issue-close: 14", "remove-issue-stale-when-updated: true"],
    ...["days-before-pr-stale: -1", "days-before-pr-close: -1"],
  ]) {
    assert.ok(text.includes(`          ${line}\n`), line);
  }
});

test("each package has one area, by the files that change", () => {
  const text = readFileSync(join(root, ".github/labeler.yml"), "utf8");
  const labels = readLabels(readFileSync(join(root, ".github/labels.yml"), "utf8")).map(({ name }) => name);
  const areas = [...text.matchAll(/^"(area:[a-z]+)":\n((?: .*\n)+)/gmu)].map(([, name = "", rest = ""]) => {
    const globsIn = (rule: string) => [...rule.matchAll(/"([^"]+)"/gu)].map(([, glob = ""]) => glob);
    const rules = rest.split("- changed-files:").slice(1);
    const fits = (file: string) => (glob: string) =>
      glob.startsWith("!") ? !matchesGlob(file, glob.slice(1)) : matchesGlob(file, glob);
    return {
      name,
      globs: globsIn(rest),
      has: (file: string) =>
        rules.some((rule) =>
          rule.includes("all-globs") ? globsIn(rule).every(fits(file)) : globsIn(rule).some(fits(file)),
        ),
    };
  });
  assert.deepEqual(areas.map(({ name }) => name).sort(), labels.filter((name) => name.startsWith("area:")).sort());
  const of = (file: string) => areas.filter(({ has }) => has(file)).map(({ name }) => name);
  const packages = packagesOnDisk(root);
  for (const { folder: path, group } of packages) {
    const found = of(`${path}/src/a.ts`).filter((name) => group !== "plugins" || name !== "area:plugins");
    assert.ok(found.length === 1 || (group === "plugins" && found.length === 0), `${path}: ${found}`);
  }
  // A folder that is gone or renamed.
  const folders = areas
    .flatMap(({ globs }) => globs)
    .flatMap((glob) => /packages\/\w+\/[\w-]+(?=\/)/u.exec(glob) ?? []);
  assert.deepEqual(
    folders.filter((one) => !packages.some(({ folder: path }) => path === one)),
    [],
  );
  assert.deepEqual(of("packages/core/mail/src/a.ts"), ["area:core"]);
  assert.deepEqual(
    [of("docs/guides/a.md"), of(".github/workflows/ci.yml"), of("package.json")],
    [...[["area:docs"], ["area:ci"], []]],
  );
});
