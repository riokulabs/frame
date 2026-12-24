// Keeps issues and pull requests in order. The workflows start it with one word that says what happened. All else comes in
// through the environment, so no text from outside is ever part of a command.
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { scopesOf } from "../check/commit-format/commit-format.ts";
import { connect, type GitHub, type Pull } from "./github.ts";
import { onAnswer, onEveryIssue, onIssue } from "./issues.ts";
import { fitLabels, readLabels } from "./labels.ts";
import { onMain, onPull, problemsOf, pullsOf } from "./pulls.ts";

const { env } = process;
const root = join(import.meta.dirname, "../..");

/** The event that started the workflow, as GitHub has written it to a file. */
interface Event {
  action?: string;
  issue?: { number: number };
  comment?: { user: { login: string } | null };
  changes?: { body?: { from: string | null } };
  sender?: { login: string };
  workflow_run?: {
    event: string;
    head_branch: string | null;
    head_sha: string;
    head_repository: { full_name: string; owner: { login: string } } | null;
  };
}
const readEvent = (): Event => JSON.parse(readFileSync(env["GITHUB_EVENT_PATH"] ?? "", "utf8"));

/** In the merge queue, the branch names the pull request. */
function numberOfPull(): number {
  const [, queued] =
    /^refs\/heads\/gh-readonly-queue\/.+\/pr-([1-9]\d{0,8})-[0-9a-f]{40}$/u.exec(env["QUEUE"] ?? "") ?? [];
  const number = Number(queued ?? env["NUMBER"]);
  if (!Number.isSafeInteger(number) || number < 1) {
    throw new Error("This run names no pull request.");
  }
  return number;
}

async function checkPull(github: GitHub): Promise<void> {
  const pull = await github.read<Pull>(`pulls/${numberOfPull()}`);
  if (pull === undefined) {
    throw new Error("GitHub does not find this pull request.");
  }
  const problems = pull.state === "open" ? await problemsOf(github, pull, scopesOf(root)) : [];
  for (const problem of problems) {
    console.log(`- ${problem}`);
  }
  if (problems.length > 0) {
    process.exitCode = 1;
  }
}

/** Tells the next step of the workflow which pull requests it was. */
async function afterCheck(github: GitHub): Promise<void> {
  const { event, head_branch: branch, head_sha: commit, head_repository: from } = readEvent().workflow_run ?? {};
  if (event !== "pull_request" || !branch || !commit || !from) {
    return console.log("This check was not for a pull request, or its fork is gone.");
  }
  const found = await pullsOf(github, { owner: from.owner.login, branch, repository: from.full_name, commit });
  const open: number[] = [];
  for (const { number } of found) {
    const pull = await github.read<Pull>(`pulls/${number}`);
    if (pull !== undefined && pull.head.sha === commit) {
      await onPull(github, pull);
      open.push(...(pull.state === "open" ? [number] : []));
    }
  }
  if (env["GITHUB_OUTPUT"] !== undefined && open.length > 0) {
    appendFileSync(env["GITHUB_OUTPUT"], `numbers<<END\n${open.join("\n")}\nEND\n`);
  }
}

async function onIssueEvent(github: GitHub): Promise<void> {
  const { action = "", issue, comment, changes, sender } = readEvent();
  if (issue === undefined) {
    return onEveryIssue(github);
  }
  const { number } = issue;
  const by = sender?.login ?? "";
  return comment === undefined
    ? onIssue(github, { number, action, by, before: changes?.body?.from })
    : onAnswer(github, { number, by: comment.user?.login ?? "" });
}

const works: Readonly<Record<string, (github: GitHub) => Promise<void>>> = {
  "check-pull": checkPull,
  "after-check": afterCheck,
  main: (github) => onMain(github, () => setTimeout(5000)),
  issue: onIssueEvent,
  labels: async (github) => fitLabels(github, readLabels(readFileSync(join(root, ".github/labels.yml"), "utf8"))),
};
const work = Object.hasOwn(works, process.argv[2] ?? "") ? works[process.argv[2] ?? ""] : undefined;
if (work === undefined) {
  throw new Error(`Say what to do: ${Object.keys(works).join(", ")}.`);
}
await work(
  connect({
    api: env["GITHUB_API_URL"] ?? "https://api.github.com",
    repository: env["GITHUB_REPOSITORY"] ?? "",
    token: env["TOKEN"] ?? "",
    isReport: env["REPORT"] === "yes",
  }),
);
