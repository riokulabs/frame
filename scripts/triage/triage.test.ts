import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { mostChanges } from "./github.ts";
import { lastBeforeForms } from "./issues.ts";
import { fitLabels, readLabels } from "./labels.ts";
import { connected, standIn, type World } from "./support/stand-in.ts";
import { inForm, pullText, task } from "./support/texts.ts";

let runs = 0;
/** Runs the script as a workflow does, and gives what it says, what it hands on, and whether it is red. */
async function run(t: TestContext, world: World, command: string, event: object, env: Record<string, string> = {}) {
  const folder = mkdtempSync(join(tmpdir(), "triage-"));
  const [input, output] = [join(folder, "event.json"), join(folder, "output")];
  writeFileSync(input, JSON.stringify(event));
  writeFileSync(output, "");
  const { said } = connected(t, world);
  const { argv, env: old } = process;
  process.argv = ["node", "triage.ts", command];
  process.env = {
    ...{ GITHUB_API_URL: "https://api.example.invalid", GITHUB_REPOSITORY: "kite/frame", TOKEN: "none" },
    ...{ GITHUB_EVENT_PATH: input, GITHUB_OUTPUT: output, ...env },
  };
  runs += 1; // Another address each time, or Node.js would not run it again.
  try {
    await import(`./triage.ts?${runs}`);
    return { said, output: readFileSync(output, "utf8"), isRed: process.exitCode === 1 };
  } finally {
    Object.assign(process, { argv, env: old, exitCode: undefined });
    t.mock.restoreAll();
    rmSync(folder, { recursive: true });
  }
}
const commit = "a".repeat(40);
const queue = `refs/heads/gh-readonly-queue/main/pr-7-${commit}`;

test("the check is red for a pull request that misses something, also in the merge queue, and writes nothing", async (t) => {
  const world = standIn();
  world.issue(12);
  world.pull(7);
  for (const env of [
    { NUMBER: "7", QUEUE: "" },
    { NUMBER: "", QUEUE: queue },
  ] as const) {
    const { said, isRed } = await run(t, world, "check-pull", {}, env);
    assert.deepEqual([isRed, said.length], [true, 4]);
  }
  world.pull(7, { body: pullText() });
  assert.deepEqual(await run(t, world, "check-pull", {}, { NUMBER: "7" }), { said: [], output: "", isRed: false });
  assert.deepEqual(world.changes, []);
  for (const env of [{ NUMBER: "" }, { NUMBER: "7/../8" }, { QUEUE: "refs/heads/pr-7" }, { NUMBER: "9" }]) {
    await assert.rejects(run(t, world, "check-pull", {}, env as Record<string, string>), /pull request/);
  }
});

test("(S) after the check, only the pull request of that run gets labels, and its number goes to the next step", async (t) => {
  const world = standIn();
  world.issue(12);
  world.pull(7, { body: pullText() });
  world.pull(8, { body: pullText(), head: { ref: "patch", sha: commit, repo: { full_name: "tom/frame" } } });
  const from = { full_name: "mia/frame", owner: { login: "mia" } };
  const finished = { event: "pull_request", head_branch: "patch", head_sha: commit, head_repository: from };
  const { output } = await run(t, world, "after-check", { workflow_run: finished });
  assert.deepEqual([output, world.labelsOf(7), world.labelsOf(8)], ["numbers<<END\n7\nEND\n", ["bug"], []]);
  world.changes.length = 0;
  for (const other of [
    { event: "merge_group" },
    { head_repository: null },
    { head_sha: "b".repeat(40) },
    { head_branch: "main" },
  ]) {
    const result = await run(t, world, "after-check", { workflow_run: { ...finished, ...other } });
    assert.deepEqual([result.output, world.changes], ["", []]);
  }
});

test("(S) a push between the check and this run leaves the pull request to the check of the new commit", async (t) => {
  const world = standIn();
  world.pull(7, { body: "" });
  const from = { full_name: "mia/frame", owner: { login: "mia" } };
  const finished = { event: "pull_request", head_branch: "patch", head_sha: commit, head_repository: from };
  const { answer } = world;
  t.mock.method(world, "answer", (method: string, address: string, body?: unknown) => {
    const found = answer(method, address, body);
    world.pull(7, { body: "", head: { ref: "patch", sha: "b".repeat(40), repo: { full_name: "mia/frame" } } });
    return found;
  });
  const { output } = await run(t, world, "after-check", { workflow_run: finished });
  assert.deepEqual([output, world.changes], ["", []]);
});

test("an event of an issue, a comment and the daily run each do their work", async (t) => {
  const world = standIn();
  const [issue, sender] = [{ number: lastBeforeForms + 1 }, { login: "mia" }];
  world.issue(issue.number, { body: "It is broken" });
  await run(t, world, "issue", { action: "opened", issue, sender });
  assert.deepEqual(world.labelsOf(issue.number), ["needs info", "needs triage"]);
  await run(t, world, "issue", { action: "created", issue, sender, comment: { user: sender } });
  assert.deepEqual(world.labelsOf(issue.number), ["needs triage"]);
  world.issue(12, { state: "closed" });
  world.issue(13, { author_association: "OWNER", labels: ["blocked"], body: inForm({ ...task, "Waits for": "#12" }) });
  world.changes.length = 0;
  const { said } = await run(t, world, "issue", { schedule: "x" }, { REPORT: "yes" });
  assert.deepEqual([said, world.changes], [["Would change: #13 gets ready", "Would change: #13 loses blocked"], []]);
  await run(t, world, "issue", { schedule: "x" });
  assert.deepEqual(world.labelsOf(13), ["ready"]);
});

test("the labels on GitHub become those of the file, and one that something still has stays", async (t) => {
  const world = standIn();
  const text = readFileSync(join(import.meta.dirname, "../../.github/labels.yml"), "utf8");
  const wanted = readLabels(text);
  world.labels.set("Bug", { name: "Bug", color: "ffffff", description: null });
  world.labels.set("wontfix", { name: "wontfix", color: "ffffff", description: "" });
  world.labels.set("question", { name: "question", color: "ffffff", description: "" });
  world.issue(1, { labels: ["question"], state: "closed" });
  await run(t, world, "labels", {});
  assert.deepEqual([...world.labels.keys()].sort(), [...wanted.map(({ name }) => name), "question"].sort());
  assert.deepEqual(
    world.labels.get("bug"),
    wanted.find(({ name }) => name === "bug"),
  );
  world.changes.length = 0;
  await fitLabels(connected(t, world), wanted);
  assert.deepEqual(world.changes, []);
  for (const wrong of ["", text.replace('color: "d73a4a"', "color: red"), `${text}\n${text}`]) {
    assert.throws(() => readLabels(wrong), /\.github\/labels\.yml/);
  }
});

test("GitHub that does not answer, or answers with a mistake, stops the run and names what was asked", async (t) => {
  const github = connected(t, standIn());
  t.mock.method(globalThis, "fetch", async () => Promise.reject(new TypeError("fetch failed")));
  await assert.rejects(github.read("pulls/7"), /GitHub did not answer GET pulls\/7\. Run this again\./);
  t.mock.method(globalThis, "fetch", async () => new Response("{}", { status: 503 }));
  await assert.rejects(github.list("issues?state=open"), /GitHub answered GET issues\?state=open.* with HTTP 503\./);
});

test("one run changes only a limited number of things", async (t) => {
  const world = standIn();
  const github = connected(t, world);
  const write = () => github.write("a thing", "POST", "labels", { name: "a" });
  for (let count = 0; count < mostChanges; count += 1) {
    await write();
  }
  await assert.rejects(write(), /so it stops here/);
  assert.equal(world.changes.length, mostChanges);
});

test("the script runs without any package, because a workflow that may write installs none", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "triage-"));
  t.after(() => rmSync(folder, { recursive: true }));
  cpSync(join(import.meta.dirname, ".."), join(folder, "scripts"), { recursive: true });
  await assert.rejects(import(join(folder, "scripts/triage/triage.ts")), /Say what to do: check-pull/);
});
