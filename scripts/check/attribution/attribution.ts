// Refuses AI attribution in commits and in the text of a pull request.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import type { Result } from "../result.ts";

const tool = String.raw`(?:claude(?!\.md)|anthropic|chatgpt|openai|copilot|codex|gemini|devin|aider)\b`;

const patterns: RegExp[] = [
  // "Co-authored-by:" and the like. A person may be called Claude, so that name needs more than itself.
  /^\W*(?:co-authored|assisted|generated)-by:.*(?:@anthropic\.com|@openai\.com|@cursor\.com)/iu,
  /^\W*(?:co-authored|assisted|generated)-by:\W*(?:chatgpt|openai|(?:github )?copilot|codex|gemini|devin|aider)\b/iu,
  /^\W*(?:co-authored|assisted|generated)-by:\W*claude(?:[\s([-]+(?:ai|anthropic|code|opus|sonnet|haiku|fable|\d).*|\s*(?:<.*)?)$/iu,
  // "Generated with ..."
  new RegExp(String.raw`\b(?:generated|written|authored|created|made)\s+(?:with|by|using)\b.{0,40}?\b${tool}`, "iu"),
  /^\W*(?:generated|written|authored|created|made)\s+(?:with|by|using)\s+(?:an?\s+)?(?:ai|llm)\b/iu,
  /\u{1F916}\s*(?:generated|written|created|made)\b/iu,
  // A link to a conversation
  /(?<![\w.-])claude\.(?:ai|com)\/(?:code|chat|share|public)\//iu,
  /(?<![\w.-])chatgpt\.com\/(?:share|codex|c|s)\//iu,
  /^\W*(?:claude|codex|copilot)-session\s*:/iu,
];

const howToFix = "Remove the line. The author of a change is the person who submits it.";

export function attributionLines(text: string): { line: number; text: string }[] {
  return text
    .split(/\r\n|\r|\n/u)
    .map((line, index) => ({ line: index + 1, text: line.trim() }))
    .filter(({ text: line }) => patterns.some((pattern) => pattern.test(line)));
}

export interface Commit {
  id: string;
  /** Two or more for a merge. */
  parents: string[];
  author: string;
  committer: string;
  message: string;
}

/** Every commit up to HEAD. Throws when it cannot see them all. */
export function readCommits(folder: string): Commit[] {
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", folder, ...args], {
      encoding: "utf8",
      maxBuffer: 1024 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  if (git("rev-parse", "--is-shallow-repository").trim() !== "false") {
    throw new Error("This is a shallow clone, so not every commit can be read. Run: git fetch --unshallow");
  }
  // Each commit gives five values.
  const format = "--format=%H%x00%P%x00%an <%ae>%x00%cn <%ce>%x00%B";
  const values = git("log", "-z", "--no-show-signature", format, "HEAD").split("\0");
  const commits: Commit[] = [];
  for (let index = 0; index + 4 < values.length; index += 5) {
    const [id = "", parents = "", author = "", committer = "", message = ""] = values.slice(index, index + 5);
    commits.push({ id, parents: parents.split(" ").filter(Boolean), author, committer, message });
  }
  if (commits.length === 0) {
    throw new Error("git log gave none");
  }
  return commits;
}

export function checkCommits(folder: string): Result {
  let commits: Commit[];
  try {
    commits = readCommits(folder);
  } catch (error) {
    return {
      problems: [`cannot read the commits: ${(error as Error).message.trim()}. Run this in a full git clone.`],
      note: "",
    };
  }
  const problems: string[] = [];
  for (const { id, author, committer, message } of commits) {
    const name = `commit ${id.slice(0, 12)}`;
    for (const found of attributionLines(message)) {
      problems.push(
        `${name}, line ${found.line}: "${found.text}". ${howToFix} Rewrite the commit: git rebase -i ${id.slice(0, 12)}^`,
      );
    }
    for (const person of new Set([author, committer])) {
      if (attributionLines(`Co-authored-by: ${person}`).length > 0) {
        problems.push(`${name} has the author or committer "${person}". Commit again under a person's name.`);
      }
    }
  }
  return { problems, note: `${commits.length} commits read` };
}

/** The pull request of this CI run, or a note that says why there is none. Throws when it cannot be read. */
export function readPullRequest(env: NodeJS.ProcessEnv): { title: string; body: string } | string {
  if (env.GITHUB_ACTIONS !== "true") {
    return "the text of the pull request is not visible here, only CI checks it";
  }
  let event: { pull_request?: { title?: string | null; body?: string | null } };
  try {
    event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH ?? "", "utf8"));
  } catch (error) {
    throw new Error(`cannot read the event of this CI run: ${(error as Error).message}`);
  }
  if (event.pull_request === undefined) {
    return "this run is not for a pull request, so there is no text to check";
  }
  return { title: event.pull_request.title ?? "", body: event.pull_request.body ?? "" };
}

export function checkPullRequestText(env: NodeJS.ProcessEnv): Result {
  let pullRequest: ReturnType<typeof readPullRequest>;
  try {
    pullRequest = readPullRequest(env);
  } catch (error) {
    return { problems: [(error as Error).message], note: "" };
  }
  if (typeof pullRequest === "string") {
    return { problems: [], note: pullRequest };
  }
  const { title, body } = pullRequest;
  const problems = (
    [
      ["title", title],
      ["text", body],
    ] as const
  ).flatMap(([part, text]) =>
    attributionLines(text).map(
      (found) => `pull request ${part}, line ${found.line}: "${found.text}". ${howToFix} Edit it on GitHub.`,
    ),
  );
  return { problems, note: "title and text of the pull request read" };
}
