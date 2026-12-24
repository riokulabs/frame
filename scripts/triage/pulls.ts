// What a pull request has to have, and which labels it gets.
import { join } from "node:path";
import { attributionLines } from "../check/attribution/attribution.ts";
import { formatProblems, scopesOf, types } from "../check/commit-format/commit-format.ts";
import { packagesOf } from "../check/packages.ts";
import { ownComments, settleComment, writer } from "./comment.ts";
import { changeLabels, type GitHub, type Issue, type LabelEvent, type Pull } from "./github.ts";
import { asCode, isEmpty, numbersIn, partsOf } from "./parts.ts";

const needed = ["What and why", "Issue", "How it was tested", "Breaking changes"];
/** Those of the template. */
const headings = new Set([...needed, "Example", "Checklist"]);
/** How people say that nothing breaks. */
const nothing = /^(?:(?:none|no|nothing|n\/?a|not applicable|there (?:is|are) (?:none|no|nothing))\b|[-–—]\s*$)/iu;
const isBot = ({ user }: Pull) => user?.type === "Bot" && user.login === "dependabot[bot]";
/** A stranger cannot give a label to every issue by naming them all. */
const mostNamed = 10;

/** The issues that it closes, or of which it is a part. */
export function namedIn({ body, base }: Pick<Pull, "body" | "base">): number[] {
  const own = `https://github.com/${base.repo.full_name}/issues/`;
  const part = (partsOf(body, headings).get("Issue") ?? "").replaceAll(own, "#");
  const found = part.matchAll(
    /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|part of):?\s+((?:#\d+[\s,]*(?:and\s+)?)+)/giu,
  );
  return numbersIn([...found].map(([, numbers]) => numbers).join(" ")).slice(0, mostNamed);
}

const kindOf = (type: string) => ({ feat: "feature", fix: "bug", docs: "docs" })[type] ?? "chore";
const ofTitle = ["feature", "bug", "docs", "chore", "breaking"];

/** Nothing for a title without the agreed form: its labels stay as they are until it is repaired. */
export function labelsOf(title: string): string[] | undefined {
  const [, type = "", breaking] = /^([a-z]+)(?:\([^()]*\))?(!)?: \S/u.exec(title) ?? [];
  return types.includes(type) ? [kindOf(type), ...(breaking === undefined ? [] : ["breaking"])] : undefined;
}

/** One sentence for each thing that is missing or wrong. `scopes` are the names that a title may have in its brackets. */
export async function problemsOf(github: GitHub, pull: Pull, scopes: string[]): Promise<string[]> {
  const { title, base } = pull;
  const body = pull.body ?? "";
  const parts = partsOf(body, headings);
  const problems = formatProblems(`${title}\n\n${body}`, scopes, true).map((one) => `Title: ${asCode(one)}`);
  for (const { line } of attributionLines(`${title}\n${body}`)) {
    const place = line === 1 ? "The title" : `Line ${line - 1} of the text`;
    problems.push(`${place} names a tool as the author. Take it out: the author is the person who sends the change.`);
  }
  if (base.ref !== "main" && !base.ref.startsWith("release/")) {
    problems.push("It goes into a branch that is neither `main` nor `release/...`. Change the branch at the top.");
  }
  if (isBot(pull)) {
    return problems;
  }
  const empty = needed.filter((heading) => isEmpty(parts.get(heading)));
  problems.push(...empty.map((heading) => `The part **${heading}** is missing or empty.`));
  const breaks = parts.get("Breaking changes") ?? "";
  if (!isEmpty(breaks) && !nothing.test(breaks) && !/^[^\s:]*!: /u.test(title)) {
    problems.push('**Breaking changes** says that something breaks, but the title has no "!" before the colon.');
  }
  if (!empty.includes("Issue")) {
    problems.push(...(await problemsOfIssue(github, namedIn(pull))));
  }
  return problems;
}

async function problemsOfIssue(github: GitHub, named: readonly number[]): Promise<string[]> {
  for (const number of named) {
    const issue = await github.read<Issue>(`issues/${number}`);
    if (issue?.state === "open" && issue.pull_request === undefined) {
      return [];
    }
  }
  return [
    named.length === 0
      ? 'The part **Issue** names none. Write "Closes #12", or "Part of #12" if more is to come.'
      : "None of the issues that it names is an open issue.",
  ];
}

const textOf = (problems: readonly string[]) =>
  `Thank you for this change. Before somebody can look at it, please repair this:\n\n${problems
    .map((one) => `- ${one}`)
    .join("\n")}\n\nThis comment follows what you change, and goes away when all of it is done.${
    problems.some((one) => /^(?:Title:|The title|Line )/u.test(one))
      ? " The check `check` reads the title and the text again only with a new commit, or when you close this and open it again."
      : ""
  }`;

/** Those of this checkout, and the packages that are new in the last commit of the pull request, which is read as data. */
async function scopesIn(github: GitHub, { head }: Pull): Promise<string[]> {
  const tree = await github.read<{ tree: { path: string }[] }>(`git/trees/${head.sha}?recursive=1`);
  const packages = packagesOf((tree?.tree ?? []).map(({ path }) => path));
  return [...scopesOf(join(import.meta.dirname, "../..")), ...packages.map(({ name }) => name)];
}

/** Those that belong to a finished check. GitHub does not name them for a fork, and a branch alone can have several. */
export async function pullsOf(
  github: GitHub,
  { owner, branch, repository, commit }: { owner: string; branch: string; repository: string; commit: string },
): Promise<Pull[]> {
  const found = await github.list<Pull>(`pulls?state=all&head=${encodeURIComponent(`${owner}:${branch}`)}`);
  return found.filter(({ head }) => head.sha === commit && head.repo?.full_name === repository);
}

/** `pull` has to be read by itself: a list does not say whether it can be merged. */
export async function onPull(github: GitHub, pull: Pull): Promise<void> {
  const labels = labelsOf(pull.title);
  const isOpen = pull.state === "open";
  if (isOpen) {
    await changeLabels(github, pull, {
      ...(labels && { add: labels, remove: ofTitle }),
    });
    await onConflict(github, pull);
    const problems = await problemsOf(github, pull, await scopesIn(github, pull));
    const text = problems.length === 0 ? undefined : textOf(problems);
    await settleComment(github, pull, await ownComments(github, pull), text);
  }
  await onNamed(github, pull);
}

/**
 * Whether this pull request puts an issue in progress. Anybody can open one and name every issue, so it has to come from a
 * branch of this repository, or from somebody to whom the team has assigned the issue.
 */
const isWorkOn = ({ user, head, base }: Pull, { assignees }: Issue) =>
  head.repo?.full_name === base.repo.full_name || assignees.some(({ login }) => login === user?.login);

/** Whether the script was the last one to set this label. What a person has set stays. */
async function isOurs(github: GitHub, { number }: Issue, label: string): Promise<boolean> {
  const events = await github.list<LabelEvent>(`issues/${number}/events`);
  return events.findLast((one) => one.event === "labeled" && one.label?.name === label)?.actor?.login === writer;
}

/** The issues that a pull request names are in progress as long as an open one works on them. */
async function onNamed(github: GitHub, pull: Pull): Promise<void> {
  const label = "in progress";
  const named = namedIn(pull);
  const open = named.length === 0 ? [] : await github.list<Pull>("pulls?state=open");
  for (const number of named) {
    const issue = await github.read<Issue>(`issues/${number}`);
    if (issue === undefined || issue.pull_request !== undefined) {
      continue;
    }
    const isInWork =
      issue.state === "open" && open.some((other) => namedIn(other).includes(number) && isWorkOn(other, issue));
    if (isInWork) {
      await changeLabels(github, issue, { add: [label] });
    } else if (issue.labels.some(({ name }) => name === label) && (await isOurs(github, issue, label))) {
      await changeLabels(github, issue, { remove: [label] });
    }
  }
}

async function onConflict(github: GitHub, pull: Pull): Promise<void> {
  // While GitHub still works it out, the label stays as it is.
  if (pull.mergeable !== null) {
    await changeLabels(github, pull, { [pull.mergeable ? "remove" : "add"]: ["needs rebase"] });
  }
}

/** After a change of main, every open one can have a conflict. GitHub works that out only once somebody asks. */
export async function onMain(github: GitHub, wait: () => Promise<unknown>): Promise<void> {
  let open = (await github.list<Pull>("pulls?state=open")).map(({ number }) => number);
  for (let tries = 0; tries < 5 && open.length > 0; tries += 1) {
    if (tries > 0) {
      await wait();
    }
    const unknown: number[] = [];
    for (const number of open) {
      const pull = await github.read<Pull>(`pulls/${number}`);
      if (pull?.state === "open") {
        await onConflict(github, pull);
        unknown.push(...(pull.mergeable === null ? [number] : []));
      }
    }
    open = unknown;
  }
}
