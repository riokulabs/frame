// Keeps the labels and our comment of an issue as they should be.
import { answered, ownComments, settleComment } from "./comment.ts";
import { labelsFrom, missingIn, waitsFor } from "./forms.ts";
import { changeLabels, type GitHub, type Issue } from "./github.ts";
import { issuesOf, waitingOf } from "./waiting.ts";

/**
 * The last number before the new forms were on main. Nobody asks an older issue for what its form did not have: whoever
 * does not answer is closed after 28 days.
 */
export const lastBeforeForms = 1254;
const waitingForAnswer = ["needs info", "needs reproduction"];
const ourBots = ["dependabot[bot]", "github-actions[bot]"];
const team = ["OWNER", "MEMBER", "COLLABORATOR"];

const isOfTeam = ({ author_association: role }: Issue) => team.includes(role);
const has = ({ labels }: Issue, name: string) => labels.some((label) => label.name === name);
/** Somebody of the team has looked at it. */
const isDecided = ({ labels }: Issue) =>
  labels.some(({ name }) => name === "ready" || name === "blocked" || name.startsWith("priority:"));

const thanks = "Thank you for writing this down.";
const goesAway = "Edit the text above to add it. This comment then goes away by itself.";
function textFor(missing: ReturnType<typeof missingIn>, mistakes: readonly string[]): string | undefined {
  const parts = [
    ...(missing === "no form"
      ? [`${thanks} It does not follow one of our forms, so we cannot see what we need to help. ${goesAway}`]
      : missing.length > 0
        ? [
            `${thanks} We still need this to be able to help:\n\n${missing.map((one) => `- ${one}`).join("\n")}\n\n${goesAway}`,
          ]
        : []),
    ...mistakes,
  ];
  return parts.length === 0 ? undefined : parts.join("\n\n");
}

interface Labels {
  readonly add?: readonly string[];
  readonly remove?: readonly string[];
}

/** What the writer has left out, and what our comment then says. Nobody asks again once they have answered in their own words. */
async function askingFor(github: GitHub, issue: Issue) {
  const comments = issue.comments > 0 ? await ownComments(github, issue) : [];
  const [first] = comments;
  if (first?.body.includes(answered)) {
    const thanked = first.body.split("\n").slice(1).join("\n");
    return { comments, missing: [], labels: {}, textWith: () => thanked };
  }
  const isAsked = issue.number > lastBeforeForms && !ourBots.includes(issue.user?.login ?? "");
  const missing = isAsked ? missingIn(issue.body, isOfTeam(issue)) : [];
  const isRepaired = missing.length === 0 && comments.length > 0;
  // Without a comment of ours, a person has set the label and asks for something else.
  const labels: Labels = missing.length > 0 ? { add: ["needs info"] } : { remove: isRepaired ? ["needs info"] : [] };
  return { comments, missing, labels, textWith: (mistakes: readonly string[]) => textFor(missing, mistakes) };
}

/**
 * Whether it can begin, from the issues that it waits for. Whoever blocks an issue for another reason takes the numbers out of
 * "Waits for", or it becomes `ready` when the last of them closes.
 */
async function readinessOf(issue: Issue, other: ReturnType<typeof issuesOf>) {
  const wasBlocked = has(issue, "blocked");
  if (!isOfTeam(issue) && !wasBlocked) {
    return { labels: {}, mistakes: [] };
  }
  const { isBlocked, mistakes } = await waitingOf(issue, other);
  if (isBlocked === true) {
    return { labels: { add: ["blocked"], remove: ["ready", "needs triage"] }, mistakes };
  }
  if (isBlocked === undefined || !wasBlocked) {
    return { labels: {}, mistakes };
  }
  // A stranger can change the text at any time, so it alone never makes their issue `ready`: a person decides.
  const labels: Labels = isOfTeam(issue) ? { add: ["ready"], remove: ["blocked"] } : { add: ["needs triage"] };
  return { labels, mistakes };
}

/** Works out what an open issue should have from its text, and changes only what differs. So a second run does nothing. */
async function reconcile(
  github: GitHub,
  issue: Issue,
  other: ReturnType<typeof issuesOf>,
  given: Labels = {},
): Promise<void> {
  const asking = await askingFor(github, issue);
  const readiness = await readinessOf(issue, other);
  const all: readonly Labels[] = [given, asking.labels, readiness.labels];
  const remove = new Set(all.flatMap((one) => one.remove ?? []));
  const add = new Set(all.flatMap((one) => one.add ?? []));
  if (remove.has("needs triage")) {
    add.delete("needs triage");
  } else if (isDecided(issue) && !add.has("needs triage")) {
    remove.add("needs triage");
  }
  const isWaiting = waitingForAnswer.some((name) => has(issue, name) && !remove.has(name));
  if (asking.missing.length === 0 && !isWaiting) {
    remove.add("stale");
  }
  await changeLabels(github, issue, { add: [...add], remove: [...remove] });
  await settleComment(github, issue, asking.comments, asking.textWith(readiness.mistakes));
}

export interface IssueEvent {
  readonly number: number;
  readonly action: string;
  /** The text before it was edited. Absent if only something else was, such as the title. */
  readonly before?: string | null | undefined;
  /** Who caused it. */
  readonly by?: string;
}

export async function onIssue(github: GitHub, { number, action, before, by }: IssueEvent): Promise<void> {
  const issue = await github.read<Issue>(`issues/${number}`);
  if (issue === undefined || issue.pull_request !== undefined) {
    return;
  }
  if (action === "closed" || action === "reopened") {
    await onOthers(github, issue);
  }
  if (issue.state === "closed") {
    const isRepaired =
      action === "edited" && by === issue.user?.login && missingIn(issue.body, isOfTeam(issue)).length === 0;
    return isRepaired ? openAgain(github, issue) : undefined;
  }
  if (action === "labeled" || action === "unlabeled") {
    return changeLabels(github, issue, { remove: isDecided(issue) ? ["needs triage"] : [] });
  }
  return reconcile(github, issue, issuesOf(github, [issue]), labelsAfter(issue, action, before));
}

/** What the form says. An older issue has another form, which would give it a wrong kind. */
function labelsAfter(issue: Issue, action: string, before: IssueEvent["before"]): Labels {
  const read = (body: string | null) => (issue.number > lastBeforeForms ? labelsFrom(body) : []);
  if (action === "opened") {
    return { add: [...read(issue.body), ...(isDecided(issue) ? [] : ["needs triage"])] };
  }
  if (action !== "edited" || before === undefined) {
    return {};
  }
  // Only what this edit changed. What a person has set or taken away in the meantime stays as it is.
  const [old, now] = [new Set(read(before)), new Set(read(issue.body))];
  return { add: [...now.difference(old)], remove: [...old.difference(now)] };
}

/** The writer has answered: nobody waits for them any more, and somebody of the team has to look again. */
export async function onAnswer(github: GitHub, { number, by }: { number: number; by: string }): Promise<void> {
  const issue = await github.read<Issue>(`issues/${number}`);
  if (issue === undefined || issue.pull_request !== undefined || issue.user?.login !== by) {
    return;
  }
  if (!waitingForAnswer.some((name) => has(issue, name))) {
    return;
  }
  const comments = await ownComments(github, issue);
  if (comments.length > 0) {
    await settleComment(github, issue, comments, `${answered}\nThank you for the answer. Somebody will look at it.`);
  }
  await (issue.state === "closed"
    ? openAgain(github, issue)
    : changeLabels(github, issue, { add: ["needs triage"], remove: [...waitingForAnswer, "stale"] }));
}

/** Only one that was closed because nobody answered. It still has the label of the reminder. */
async function openAgain(github: GitHub, issue: Issue): Promise<void> {
  if (has(issue, "stale")) {
    await github.write(`#${issue.number} is opened again`, "PATCH", `issues/${issue.number}`, { state: "open" });
    await changeLabels(github, issue, { add: ["needs triage"], remove: [...waitingForAnswer, "stale"] });
  }
}

const openIssues = async (github: GitHub) =>
  (await github.list<Issue>("issues?state=open")).filter(({ pull_request: pull }) => pull === undefined);

/** Those that wait for this one. */
async function onOthers(github: GitHub, issue: Issue): Promise<void> {
  const all = await openIssues(github);
  const other = issuesOf(github, [...all.filter(({ number }) => number !== issue.number), issue]);
  for (const one of all.filter(
    ({ number, body }) => number !== issue.number && waitsFor(body).includes(issue.number),
  )) {
    await reconcile(github, one, other);
  }
}

/** Once a day, for an event that got lost. One issue that fails does not stop the others, but the run is red. */
export async function onEveryIssue(github: GitHub): Promise<void> {
  const all = await openIssues(github);
  const other = issuesOf(github, all);
  const failed: string[] = [];
  for (const issue of all) {
    await reconcile(github, issue, other).catch((error: Error) => failed.push(`#${issue.number}: ${error.message}`));
  }
  if (failed.length > 0) {
    throw new Error(`These issues could not be looked at:\n${failed.join("\n")}`);
  }
}
