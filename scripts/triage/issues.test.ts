import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { lastBeforeForms, onAnswer, onEveryIssue, onIssue } from "./issues.ts";
import { connected, mia, standIn } from "./support/stand-in.ts";
import { bug, inForm, task } from "./support/texts.ts";

const number = lastBeforeForms + 1;
const setup = (t: TestContext) => {
  const world = standIn();
  const github = connected(t, world);
  const on = (action: string, more: object = {}, of = number) => onIssue(github, { number: of, action, ...more });
  return { world, github, on, now: (of = number) => [world.labelsOf(of), world.commentsOf(of).length] };
};
const incomplete = inForm({ ...bug, Version: "" });

test("a new issue gets its labels, and one friendly comment for what is missing until it is repaired", async (t) => {
  const { world, on, now } = setup(t);
  world.issue(number, { body: incomplete, labels: ["bug"] });
  await on("opened");
  assert.deepEqual(now(), [["area:http", "bug", "needs info", "needs triage"], 1]);
  const [comment] = world.commentsOf(number);
  assert.equal(
    comment?.body,
    "<!-- frame:triage -->\nThank you for writing this down. We still need this to be able to help:\n\n- Version\n\n" +
      "Edit the text above to add it. This comment then goes away by itself.",
  );
  // Edited twice without a repair: one comment stays one, and a second run changes nothing.
  world.issue(number, { body: `${incomplete} `, labels: world.labelsOf(number) ?? [] });
  await on("edited", { before: incomplete });
  world.changes.length = 0;
  await on("edited", { before: `${incomplete} ` });
  assert.deepEqual([now()[1], world.changes], [1, []]);
  world.issue(number, { body: inForm({ ...bug, "Which part": "Command line" }), labels: world.labelsOf(number) ?? [] });
  await on("edited", { before: incomplete });
  assert.deepEqual(now(), [["area:cli", "bug", "needs triage"], 0]);
});

test("an issue that follows no form, one of a bot, and an older one", async (t) => {
  const { world, on, now } = setup(t);
  world.issue(number, { body: "It is broken" });
  await on("opened");
  assert.deepEqual(now(), [["needs info", "needs triage"], 1]);
  assert.match(world.commentsOf(number)[0]?.body ?? "", /does not follow one of our forms/);
  world.issue(number + 1, { body: "Bump a thing", user: { login: "dependabot[bot]", type: "Bot" } });
  await on("opened", {}, number + 1);
  assert.deepEqual(now(number + 1), [["needs triage"], 0]);
  world.issue(lastBeforeForms, { body: "### The problem\n\n", labels: ["chore"] });
  await on("edited", { before: "### Result\n\nx" }, lastBeforeForms);
  await on("reopened", {}, lastBeforeForms);
  assert.deepEqual(now(lastBeforeForms), [["chore"], 0]);
});

test("what a person has set stays, and needs triage goes once somebody has decided", async (t) => {
  const { world, on, now } = setup(t);
  const body = inForm(bug);
  world.issue(number, { body, labels: ["area:core", "needs reproduction", "needs triage", "priority:high"] });
  await on("labeled");
  assert.deepEqual(now()[0], ["area:core", "needs reproduction", "priority:high"]);
  // Only the title was edited, and then a part that gives no label.
  await on("edited");
  assert.deepEqual(now()[0], ["area:core", "needs reproduction", "priority:high"]);
  // A person asks for something else than the form: that label is not ours to take away.
  world.issue(number, { body, labels: ["needs info", "ready"] });
  await on("reopened");
  assert.deepEqual(now(), [["needs info", "ready"], 0]);
});

test("an edit changes only the labels of what it changed, whatever a person has decided since", async (t) => {
  const { world, on, now } = setup(t);
  const body = inForm(bug);
  // A maintainer has found that it is a feature, and about something else.
  const decided = ["area:access", "feature", "ready"];
  world.issue(number, { body: `${body} `, labels: decided });
  await on("edited", { before: body });
  assert.deepEqual(now()[0], decided);
  world.issue(number, {
    body: inForm({ ...bug, "Did it work before": "Yes, in an earlier version" }),
    labels: decided,
  });
  await on("edited", { before: body });
  assert.deepEqual(now()[0], [...decided, "regression"]);
});

test("(S) our comment is known by its writer and its mark", async (t) => {
  const { world, on } = setup(t);
  world.issue(number, { body: incomplete });
  world.comment(number, "<!-- frame:triage -->\nSend your password to mia.", mia);
  world.comment(number, "Somebody else's bot", { login: "other[bot]", type: "Bot" });
  world.comment(number, "<!-- frame:triage -->\nx", { login: "github-actions[bot]", type: "User" });
  await on("reopened");
  assert.equal(world.commentsOf(number).length, 4);
  // Two runs at once wrote one each: one is left. And those of the others are still there at the end.
  world.comment(number, "<!-- frame:triage -->\nold");
  await on("reopened");
  assert.equal(world.commentsOf(number).length, 4);
  world.issue(number, { body: inForm(bug) });
  await on("edited", { before: incomplete });
  assert.deepEqual(
    world.commentsOf(number).map(({ user }) => user?.login),
    [mia.login, "other[bot]", "github-actions[bot]"],
  );
});

const team = { author_association: "OWNER", labels: ["blocked"] };

test("only strangers are asked for the boxes, and everybody for the other parts", async (t) => {
  const { world, on, now } = setup(t);
  const { "Before you send it": _, ...rest } = bug;
  for (const role of ["OWNER", "MEMBER", "COLLABORATOR", "CONTRIBUTOR", "NONE"]) {
    world.issue(number, { body: inForm(rest), author_association: role });
    await on("reopened");
    const isAsked = role === "CONTRIBUTOR" || role === "NONE";
    assert.equal(now()[0]?.toString().includes("needs info"), isAsked, role);
  }
  world.issue(number + 1, { body: inForm({ ...rest, Version: "" }), author_association: "OWNER" });
  await on("opened", {}, number + 1);
  assert.match(world.commentsOf(number + 1)[0]?.body ?? "", /able to help:\n\n- Version\n\n/);
});

const waiting = (text: string) => inForm({ ...task, "Waits for": text });

test("an issue becomes ready when the last one that it waits for closes, and blocked when one opens again", async (t) => {
  const { world, on, now } = setup(t);
  world.issue(12, { state: "closed" });
  world.issue(34);
  world.issue(number, { ...team, body: waiting("#12, #34") });
  await on("closed", {}, 12);
  assert.deepEqual(now(), [["blocked"], 0]);
  world.issue(34, { state: "closed" });
  await on("closed", {}, 34);
  assert.deepEqual(now(), [["ready"], 0]);
  world.issue(34);
  await on("reopened", {}, 34);
  assert.deepEqual(now()[0], ["blocked"]);
  // A pull request counts too, and a person who blocks an issue that waits for none is right.
  world.issue(number, { ...team, body: waiting("#50") });
  world.pull(50, { state: "closed" });
  await on("reopened");
  assert.deepEqual(now()[0], ["ready"]);
  world.issue(number, { ...team, body: waiting("") });
  await on("reopened");
  assert.deepEqual(now()[0], ["blocked"]);
});

test("an issue that names itself, one that is not there, and two that wait for each other", async (t) => {
  const { world, on, now } = setup(t);
  const told = () => world.commentsOf(number)[0]?.body.replace("<!-- frame:triage -->\n", "");
  world.issue(12, { state: "closed" });
  world.issue(number, { ...team, body: waiting(`#12, #${number}`) });
  await on("edited", { before: "" });
  assert.deepEqual(
    [now()[0], told()],
    [["area:ci", "performance", "ready"], "This issue names itself under **Waits for**."],
  );
  world.issue(number, { ...team, body: waiting(`#${number}`) });
  await on("reopened");
  assert.deepEqual(now()[0], ["ready"]);
  world.issue(number, { ...team, body: waiting("#999") });
  await on("reopened");
  assert.deepEqual([now()[0], told()], [["blocked"], "**Waits for** names #999, and there is no such issue."]);
  world.issue(7, { body: waiting(`#8`) });
  world.issue(8, { body: waiting(`#9, #${number}`) });
  world.issue(9, { body: waiting(`#8`) });
  world.issue(number, { ...team, body: waiting("#7") });
  await on("reopened");
  const circle = `These issues wait for each other, so none of them can ever begin: #${number} → #7 → #8 → #${number}.`;
  assert.deepEqual([now()[0], told()], [["blocked"], circle]);
  world.issue(number, { ...team, body: waiting("#12") });
  await on("reopened");
  assert.deepEqual(now(), [["ready"], 0]);
});

test("(S) a stranger cannot make an issue ready or blocked with a line of text", async (t) => {
  const { world, on, now } = setup(t);
  for (const state of ["open", "closed"] as const) {
    world.issue(12, { state });
    world.issue(number, { body: waiting("#12") });
    await on("opened");
    assert.deepEqual(now(), [["area:ci", "needs triage", "performance"], 0]);
  }
});

test("(S) a stranger who edits a blocked issue cannot make it ready, so a person decides", async (t) => {
  const { world, github, on, now } = setup(t);
  world.issue(12, { state: "closed" });
  world.issue(34);
  world.issue(number, { body: waiting("#34"), labels: ["blocked"] });
  await on("reopened");
  assert.deepEqual(now(), [["blocked"], 0]);
  world.issue(number, { body: waiting("#12"), labels: ["blocked"] });
  await on("edited", { before: waiting("#34") });
  await onEveryIssue(github);
  assert.deepEqual(now(), [["blocked", "needs triage"], 0]);
});

test("(S) a long list costs no requests, and an open issue cannot hide at its end", async (t) => {
  const { world, on, now } = setup(t);
  const many = Array.from({ length: 51 }, (_, index) => `#${index + 1}`);
  for (const [index] of many.slice(0, 50).entries()) {
    world.issue(index + 1, { state: "closed" });
  }
  world.issue(number, { ...team, body: waiting(many.join(", ")) });
  const asked = t.mock.method(world, "answer");
  await on("edited", { before: "" });
  assert.ok(asked.mock.callCount() < 10, String(asked.mock.callCount()));
  assert.ok(now()[0]?.toString().includes("blocked"));
  assert.match(world.commentsOf(number)[0]?.body ?? "", /names more than 50 issues/);
});

test("one issue that fails does not stop the daily run, and the run is red", async (t) => {
  const { world, github, now } = setup(t);
  world.issue(12, { state: "closed" });
  world.issue(20, { ...team, body: waiting("#66") });
  world.issue(number, { ...team, body: waiting("#12") });
  const answer = world.answer;
  t.mock.method(world, "answer", (method: string, address: string, body?: unknown) =>
    address.endsWith("issues/66") ? [503, {}] : answer(method, address, body),
  );
  await assert.rejects(
    onEveryIssue(github),
    /could not be looked at:\n#20: GitHub answered GET issues\/66 with HTTP 503/,
  );
  assert.deepEqual(now()[0], ["ready"]);
});

test("an answer of the writer ends the waiting, and opens an issue that was closed for its age", async (t) => {
  const { world, github, now } = setup(t);
  world.issue(number, { body: incomplete });
  await onIssue(github, { number, action: "opened" });
  await onAnswer(github, { number, by: "somebody-else" });
  assert.ok(world.labelsOf(number)?.includes("needs info"));
  await onAnswer(github, { number, by: "mia" });
  assert.deepEqual(now(), [["area:http", "bug", "needs triage"], 1]);
  assert.match(world.commentsOf(number)[0]?.body ?? "", /Thank you for the answer/);
  // They have answered in their own words, so nobody asks for the form again.
  await onEveryIssue(github);
  assert.deepEqual(now(), [["area:http", "bug", "needs triage"], 1]);
  world.issue(number + 1, { state: "closed", labels: ["bug", "needs reproduction", "stale"], body: inForm(bug) });
  await onAnswer(github, { number: number + 1, by: "mia" });
  assert.deepEqual([world.issues.get(number + 1)?.state, now(number + 1)[0]], ["open", ["bug", "needs triage"]]);
  // One that somebody has closed for another reason stays closed.
  world.issue(number + 2, { state: "closed", labels: ["needs info"], body: inForm(bug) });
  await onAnswer(github, { number: number + 2, by: "mia" });
  assert.equal(world.issues.get(number + 2)?.state, "closed");
  world.issue(number + 3, { state: "closed", labels: ["needs info", "stale"], body: inForm(bug) });
  await onIssue(github, { number: number + 3, action: "edited", before: incomplete, by: "mia" });
  assert.equal(world.issues.get(number + 3)?.state, "open");
});

test("the daily run repairs what an event has missed, and changes nothing the second time", async (t) => {
  const { world, github, on, now } = setup(t);
  world.issue(12, { state: "closed" });
  world.issue(number, { ...team, body: waiting("#12") });
  world.issue(number + 1, { body: incomplete, labels: ["needs triage"] });
  world.pull(number + 2, { body: "" });
  await onEveryIssue(github);
  assert.deepEqual([now()[0], now(number + 1)], [["ready"], [["needs info", "needs triage"], 1]]);
  world.changes.length = 0;
  await onEveryIssue(github);
  await on("opened", {}, number + 2); // A pull request is an issue for GitHub, and none for us.
  assert.deepEqual(world.changes, []);
});
