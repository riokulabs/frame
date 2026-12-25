import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Pull } from "./github.ts";
import { labelsOf, namedIn, onMain, onPull, problemsOf, pullsOf } from "./pulls.ts";
import { connected, standIn } from "./support/stand-in.ts";
import { pullText } from "./support/texts.ts";

const setup = (t: TestContext) => {
  const world = standIn();
  world.issue(12);
  const github = connected(t, world);
  const run = (number = 7) => onPull(github, world.pulls.get(number) ?? assert.fail());
  return { world, github, run };
};
const base = { ref: "main", repo: { full_name: "kite/frame" } };
const breaking = "The option is gone.\n\nBREAKING CHANGE: the option `a` is gone";

test("a pull request that has all it needs is green", async (t) => {
  const { world, github } = setup(t);
  for (const [title, answers] of [
    ["fix(http): a thing", {}],
    ["fix: a thing", { Issue: "Part of #12, and it closes #13." }],
    ["feat(http)!: a thing", { "Breaking changes": breaking }],
  ] as const) {
    world.pull(7, { title, body: pullText(answers) });
    assert.deepEqual(await problemsOf(github, world.pulls.get(7) as Pull, ["http"]), [], title);
  }
  world.pull(7, { body: pullText(), base: { ...base, ref: "release/1.x" } });
  assert.deepEqual(await problemsOf(github, world.pulls.get(7) as Pull, ["http"]), []);
  // A bot of ours fills in no template, but its title still becomes the commit.
  world.pull(7, { title: "build(deps): bump a", user: { login: "dependabot[bot]", type: "Bot" } });
  assert.deepEqual(await problemsOf(github, world.pulls.get(7) as Pull, ["deps"]), []);
});

test("people order what they write, and say in their own words that nothing breaks", async (t) => {
  const { world, github } = setup(t);
  for (const answers of [
    { "How it was tested": "**Unit tests**\n\n`node --test`" },
    { "How it was tested": "### By hand\n\nTwo requests" },
    { Issue: "Closes https://github.com/kite/frame/issues/12" },
    ...["N/A", "n/a.", "-", "There are none", "Not applicable"].map((text) => ({ "Breaking changes": text })),
  ]) {
    world.pull(7, { body: pullText(answers) });
    assert.deepEqual(await problemsOf(github, world.pulls.get(7) as Pull, ["http"]), [], JSON.stringify(answers));
  }
  // The same number in another repository is none of ours.
  const other = pullText({ Issue: "Closes https://github.com/tom/frame/issues/12" });
  assert.deepEqual(namedIn({ base, body: other }), []);
});

test("each thing that is missing or wrong is one sentence", async (t) => {
  const { world, github } = setup(t);
  world.issue(20, { state: "closed" });
  world.pull(21);
  const noIssue = 'The part **Issue** names none. Write "Closes #12", or "Part of #12" if more is to come.';
  const notOpen = "None of the issues that it names is an open issue.";
  const cases: [Parameters<typeof world.pull>[1], RegExp | string][] = [
    [{ body: pullText({ "What and why": "" }) }, "The part **What and why** is missing or empty."],
    [{ body: pullText({ Issue: "" }) }, "The part **Issue** is missing or empty."],
    [{ body: pullText({ "How it was tested": "<!-- x -->" }) }, "The part **How it was tested** is missing or empty."],
    [{ body: pullText({ "Breaking changes": "" }) }, "The part **Breaking changes** is missing or empty."],
    [{ body: pullText({ Issue: "See #12" }) }, noIssue],
    [{ body: pullText({ Issue: "Closes kite/other#12" }) }, noIssue],
    [{ body: pullText({ Issue: "Closes #20" }) }, notOpen],
    [{ body: pullText({ Issue: "Closes #21" }) }, notOpen],
    [{ body: pullText({ Issue: "Closes #999" }) }, notOpen],
    [{ body: pullText({ "Breaking changes": "The option is gone." }) }, /something breaks, but the title has no "!"/],
    [{ body: pullText(), title: "fix(http)!: a thing" }, /^Title: `.*no line "BREAKING CHANGE/],
    [{ body: pullText(), title: "A thing" }, /^Title: `"A thing": write it as/],
    [{ body: pullText(), title: "fix(kitchen): a thing" }, /^Title: `.*scope "kitchen" is not known/],
    [{ body: pullText(), base: { ...base, ref: "other" } }, /neither `main` nor `release/],
    [{ body: `${pullText()}\nCo-authored-by: Codex <a@example.org>` }, /names a tool as the author/],
  ];
  for (const [pull, expected] of cases) {
    world.pull(7, pull);
    const problems = await problemsOf(github, world.pulls.get(7) as Pull, ["http"]);
    assert.equal(problems.length, 1, JSON.stringify([pull, problems]));
    typeof expected === "string" ? assert.equal(problems[0], expected) : assert.match(problems[0] ?? "", expected);
  }
});

test("the comment follows the changes, and the labels follow the title", async (t) => {
  const { world, run } = setup(t);
  world.pull(7, { title: "feat(http): a", labels: ["area:http", "bug", "exp"] });
  await run();
  assert.deepEqual([world.labelsOf(7), world.commentsOf(7).length], [["area:http", "exp", "feature"], 1]);
  assert.match(world.commentsOf(7)[0]?.body ?? "", /- The part \*\*Issue\*\* is missing or empty\.\n/);
  world.changes.length = 0;
  await run();
  assert.deepEqual(world.changes, []);
  world.pull(7, { title: "feat(http)!: a", labels: ["feature"], body: pullText({ "Breaking changes": breaking }) });
  await run();
  assert.deepEqual([world.labelsOf(7), world.commentsOf(7)], [["breaking", "feature"], []]);
  // A title without the agreed form says nothing about the kind.
  world.pull(7, { title: "chore: a", labels: ["breaking", "bug"], body: pullText() });
  await run();
  assert.deepEqual(world.labelsOf(7), ["breaking", "bug"]);
});

test("a fork gets labels and a comment like everybody, also for a package that is new in it", async (t) => {
  const { world, run } = setup(t);
  world.files.push("packages/core/cache/package.json");
  world.pull(7, { title: "feat(cache): a", body: pullText() });
  await run();
  assert.deepEqual([world.labelsOf(7), world.commentsOf(7)], [["feature"], []]);
});

/** Only somebody who may write to the repository can have a branch in it. */
const ofTeam = { head: { ref: "a", sha: "b".repeat(40), repo: { full_name: "kite/frame" } } };

test("an issue is in progress as long as an open pull request of the team names it", async (t) => {
  const { world, run } = setup(t);
  world.pull(7, { ...ofTeam, body: pullText() });
  world.pull(8, { ...ofTeam, body: pullText({ Issue: "Part of #12" }) });
  await run(7);
  assert.deepEqual(world.labelsOf(12), ["in progress"]);
  world.pull(7, { ...ofTeam, body: pullText(), state: "closed" });
  await run(7);
  assert.deepEqual(world.labelsOf(12), ["in progress"]);
  world.pull(8, { ...ofTeam, body: pullText(), state: "closed" });
  await run(8);
  assert.deepEqual([world.labelsOf(12), world.commentsOf(8)], [[], []]);
});

test("(S) a stranger puts only those issues in progress that the team has assigned to them", async (t) => {
  const { world, run } = setup(t);
  world.issue(12, { labels: ["ready"] });
  world.issue(13, { assignees: [{ login: "mia" }] });
  world.issue(14, { assignees: [{ login: "tom" }] });
  world.issue(15, { labels: ["in progress"], assignees: [{ login: "mia" }] }); // By one of the team.
  world.issue(16);
  world.pull(8, { ...ofTeam, body: pullText({ Issue: "Part of #16" }) });
  await run(8);
  const labels = () => [12, 13, 14, 15, 16].map((number) => world.labelsOf(number)?.join());
  const body = pullText({ Issue: "Part of #12, #13, #14, #15, #16" });
  world.pull(7, { body });
  await run();
  assert.deepEqual(labels(), ["ready", "in progress", "", "in progress", "in progress"]);
  world.pull(7, { body, state: "closed" });
  await run();
  assert.deepEqual(labels(), ["ready", "", "", "in progress", "in progress"]);
});

test("a label that somebody has set again after the script stays", async (t) => {
  const { world, run } = setup(t);
  world.pull(7, { ...ofTeam, body: pullText() });
  await run();
  world.events.push({ issue: 12, event: "labeled", label: { name: "in progress" }, actor: { login: "tom" } });
  world.events.push({ issue: 12, event: "labeled", label: { name: "bug" }, actor: { login: "github-actions[bot]" } });
  world.pull(7, { ...ofTeam, body: pullText(), state: "closed" });
  await run();
  assert.deepEqual(world.labelsOf(12), ["in progress"]);
});

test("(S) a title and a text of a stranger are shown as code, and name a limited number of issues", async (t) => {
  const { world, run } = setup(t);
  const title = "feat(`@kite/team`): <img src=x> [a](https://example.org) $(touch a)";
  const many = `Closes ${Array.from({ length: 40 }, (_, index) => `#${index + 100}`).join(", ")}`;
  world.pull(7, { title, body: pullText({ Issue: many }) });
  await run();
  const [line] = world.commentsOf(7)[0]?.body.match(/^- Title: .*$/gmu) ?? [];
  assert.match(line ?? "", /^- Title: `[^`]*`$/);
  assert.match(world.commentsOf(7)[0]?.body ?? "", /again only with a new commit/);
  assert.equal(namedIn({ base, body: pullText({ Issue: many }) }).length, 10);
  assert.deepEqual([labelsOf("constructor: a"), labelsOf("fix(a)!: b")], [undefined, ["bug", "breaking"]]);
});

test("(S) only the pull request with this branch, this repository and this commit is written to", async (t) => {
  const { world, github } = setup(t);
  const [commit, other] = ["a".repeat(40), "b".repeat(40)];
  const from = (full_name: string, sha = commit) => ({ ref: "patch", sha, repo: { full_name } });
  world.pull(1, { head: from("mia/frame") });
  world.pull(2, { head: from("mia/frame", other) }); // The same branch, and a newer commit.
  world.pull(3, { head: from("mia/other") });
  world.pull(4, { head: from("tom/frame") });
  world.pull(5, { head: { ...from("mia/frame"), repo: null } });
  world.pull(6, { head: from("mia/frame"), state: "closed" });
  const asked = { owner: "mia", branch: "patch", repository: "mia/frame" };
  const numbers = async (sha: string) => (await pullsOf(github, { ...asked, commit: sha })).map(({ number }) => number);
  assert.deepEqual([await numbers(commit), await numbers(other), await numbers("c".repeat(40))], [[1, 6], [2], []]);
});

test("needs rebase follows the conflicts, and waits until GitHub knows", async (t) => {
  const { world, github } = setup(t);
  world.pull(1, { mergeable: false });
  world.pull(2, { labels: ["needs rebase"] });
  world.pull(3, { mergeable: null, labels: ["needs rebase"] });
  world.pull(4, { mergeable: null });
  let waits = 0;
  await onMain(github, async () => {
    waits += 1;
    if (waits === 1) {
      world.pull(4, { mergeable: false });
    }
  });
  assert.deepEqual([1, 2, 3, 4].map(world.labelsOf), [["needs rebase"], [], ["needs rebase"], ["needs rebase"]]);
  assert.equal(waits, 4);
});
