// Refuses a commit or a pull request title that is not a Conventional Commit. Merging uses the title and the text of the
// pull request as the commit on main, and a changelog is made from those.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { readCommits, readPullRequest } from "./attribution.ts";
import type { Result } from "./result.ts";

const types = ["feat", "fix", "docs", "test", "build", "ci", "refactor", "revert"];
const otherScopes = ["specs", "rfcs", "decisions", "spikes", "checks", "deps"];
const maximumLength = 72;

/** What a person sees as one character counts as one. */
const lengthOf = (text: string) => [...new Intl.Segmenter("en").segment(text)].length;

function formProblem(subject: string, scopes: string[]): string | undefined {
  if (subject.startsWith('Revert "')) {
    return 'write "revert: " and what is taken back.';
  }
  const parts = /^([^\s():!]+)(?:\(([^()]*)\))?!?: \S/u.exec(subject);
  if (parts === null) {
    return `write it as "type(scope)!: subject". The scope and the "!" may be left out. Types: ${types.join(", ")}.`;
  }
  const [, type = "", scope] = parts;
  if (!types.includes(type)) {
    return `the type "${type}" is not known. Use one of: ${types.join(", ")}.`;
  }
  if (scope !== undefined && !scopes.includes(scope)) {
    return `the scope "${scope}" is not known. Leave it out with its brackets, or use one of: ${scopes.join(", ")}.`;
  }
  return undefined;
}

function breakingProblem(subject: string, body: string[]): string | undefined {
  const marked = /^[^\s:]*!: /u.test(subject);
  const line = body.find((text) => text.startsWith("BREAKING CHANGE:"));
  if (line !== undefined && !/^BREAKING CHANGE: \S/u.test(line)) {
    return 'the line "BREAKING CHANGE:" needs a text that says what breaks, after one space.';
  }
  if (marked && line === undefined) {
    return 'it has "!" but no line "BREAKING CHANGE: <what breaks>" in the text below it.';
  }
  if (!marked && line !== undefined) {
    return 'the text has a line "BREAKING CHANGE:", but the subject has no "!" before the colon.';
  }
  return undefined;
}

/** `message` is a whole commit message, or the title and the text of a pull request with an empty line between them. */
export function formatProblems(message: string, scopes: string[], numberCounts = false): string[] {
  const lines = message.split(/\r\n|\r|\n/u);
  // Git takes every line up to the first empty one as the subject.
  const end = lines.findIndex((line) => line.trim() === "");
  const subject = lines.slice(0, end === -1 ? undefined : end).join(" ");
  const length = lengthOf(numberCounts ? subject : subject.replace(/ \(#\d+\)$/u, ""));
  return [
    formProblem(subject, scopes),
    length > maximumLength ? `it has ${length} characters. Use ${maximumLength} at most.` : undefined,
    breakingProblem(subject, end === -1 ? [] : lines.slice(end)),
  ]
    .filter((problem) => problem !== undefined)
    .map((problem) => `"${subject}": ${problem}`);
}

const scopesOf = (folder: string) => [
  ...readdirSync(join(folder, "packages"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => name),
  ...otherScopes,
];

export function checkCommitFormat(folder: string): Result {
  const scopes = scopesOf(folder);
  const commits = readCommits(folder).filter(({ parents }) => parents.length < 2);
  const problems = commits.flatMap(({ id, message }) =>
    formatProblems(message, scopes).map(
      (problem) => `commit ${id.slice(0, 12)}: ${problem} Rewrite the commit: git rebase -i ${id.slice(0, 12)}^`,
    ),
  );
  return { problems, note: `${commits.length} commits read` };
}

export function checkPullRequestTitle(folder: string, env: NodeJS.ProcessEnv): Result {
  const pullRequest = readPullRequest(env);
  if (typeof pullRequest === "string") {
    return { problems: [], note: pullRequest };
  }
  // GitHub adds the number itself when it merges, so a number in the title is part of its length.
  const problems = formatProblems(`${pullRequest.title}\n\n${pullRequest.body}`, scopesOf(folder), true);
  return {
    problems: problems.map((problem) => `pull request title: ${problem} Edit it on GitHub.`),
    note: "title of the pull request read",
  };
}
