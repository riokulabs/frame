// Whether the issues that another one waits for are closed.
import { waitsFor } from "./forms.ts";
import type { GitHub, Issue } from "./github.ts";

export interface Waiting {
  /** Nothing if the text names none: then only a person decides about `blocked`. */
  readonly isBlocked?: boolean;
  /** Mistakes in the text, for our comment. */
  readonly mistakes: readonly string[];
}

const mostSteps = 50;
/** Each one costs a request, and everybody can write a list. */
const mostNamed = 50;

/** Reads each issue once in a run. */
export function issuesOf(github: GitHub, known: readonly Issue[] = []) {
  const read = new Map<number, Promise<Issue | undefined>>(
    known.map((issue) => [issue.number, Promise.resolve(issue)]),
  );
  return (number: number): Promise<Issue | undefined> => {
    const found = read.get(number) ?? github.read<Issue>(`issues/${number}`);
    read.set(number, found);
    return found;
  };
}

export async function waitingOf(
  { number: own, body }: Pick<Issue, "number" | "body">,
  issue: ReturnType<typeof issuesOf>,
): Promise<Waiting> {
  const named = waitsFor(body);
  if (named.length === 0) {
    return { mistakes: [] };
  }
  if (named.length > mostNamed) {
    // Cut off, the list could hide the one that is still open.
    return { isBlocked: true, mistakes: [`**Waits for** names more than ${mostNamed} issues. Name fewer.`] };
  }
  const mistakes = named.includes(own) ? ["This issue names itself under **Waits for**."] : [];
  let isBlocked = false;
  for (const number of named.filter((one) => one !== own)) {
    const found = await issue(number);
    isBlocked ||= found?.state !== "closed";
    if (found === undefined) {
      mistakes.push(`**Waits for** names #${number}, and there is no such issue.`);
    }
  }
  const circle = isBlocked ? await circleOf(own, issue) : undefined;
  if (circle !== undefined) {
    const names = circle.map((number) => `#${number}`).join(" → ");
    mistakes.push(`These issues wait for each other, so none of them can ever begin: ${names}.`);
  }
  return { isBlocked, mistakes };
}

/** The way from this issue back to itself, over open issues. */
async function circleOf(own: number, issue: ReturnType<typeof issuesOf>): Promise<number[] | undefined> {
  const seen = new Set<number>();
  const open = [[own]];
  for (let path = open.shift(); path !== undefined && seen.size < mostSteps; path = open.shift()) {
    const found = await issue(path.at(-1) ?? own);
    const named = found?.state === "open" ? waitsFor(found.body) : [];
    if (path.length > 1 && named.includes(own)) {
      return [...path, own];
    }
    for (const next of named.filter((one) => one !== own && !seen.has(one))) {
      seen.add(next);
      open.push([...path, next]);
    }
  }
  return undefined;
}
