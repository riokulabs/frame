// What a check of a capability or of an app comes to (RFC 12 rules 25 and 31 to 34).
import type { CapabilityReport, Problem, Result } from "../report.ts";
import { applying, type Known } from "./applying.ts";
import { describeUntested } from "./untested.ts";

export { type Applying, applying, type Known } from "./applying.ts";
export { untestable } from "./untested.ts";

/** What happened with one promise. */
export interface Attempt {
  readonly promise: string;
  /** Absent when the promise never began. `answered` says whether the answer came before the promise ended. */
  readonly calls?: readonly { readonly operation: string; readonly answered: boolean }[];
  /** Its own and those after it, as they happened. A broken promise has a `contract.broken_promise` here. */
  readonly problems: readonly Problem[];
}

/** `before` has the problems from before anything ran, and `attempts` stand in the order in which they were made. */
export function capabilityResult(
  known: Known,
  before: readonly Problem[],
  attempts: readonly Attempt[],
): Pick<CapabilityReport, "result" | "promises" | "operations" | "problems"> {
  const entries = applying(known);
  const byName = new Map(attempts.map((attempt) => [attempt.promise, attempt]));
  const promises = entries.promises.map(({ name, since, state }) => ({
    ...{ name, since },
    state: state === "applies" ? stateOf(byName.get(name)) : state,
  }));
  const isWhole = promises.every(({ state }) => state !== "not run");
  const called = new Set(attempts.flatMap(({ calls = [] }) => calls.map(({ operation }) => operation)));
  const operations = entries.operations.map(({ name, since, state }) => ({
    ...{ name, since },
    state:
      state === "later"
        ? state
        : called.has(name)
          ? ("called" as const)
          : isWhole
            ? ("untested" as const)
            : ("not run" as const),
  }));
  const untested = describeUntested(known, {
    promises: promises
      .filter(({ state }) => state === "untested")
      .map(({ name }) => ({
        name,
        did: byName.get(name)?.calls?.length === 0 ? "made no call" : "ended before each of its calls had an answer",
      })),
    operations: operations.filter(({ state }) => state === "untested").map(({ name }) => name),
  });
  const problems = [
    ...before,
    ...attempts.flatMap((attempt) => attempt.problems),
    ...(untested === undefined ? [] : [untested]),
  ];
  if (problems.length === 0 && (promises.length === 0 || !isWhole)) {
    throw new TypeError("A promise did not run, and no problem says why.");
  }
  const hasFailed = problems.some(({ code }) => code !== "contract.untested");
  return {
    result: hasFailed ? "failed" : untested === undefined ? "passed" : "untested",
    promises,
    operations,
    problems,
  };
}

function stateOf(attempt: Attempt | undefined): "kept" | "broken" | "untested" | "not run" {
  if (attempt?.calls === undefined) {
    return "not run";
  }
  if (attempt.problems.some(({ code }) => code === "contract.broken_promise")) {
    return "broken";
  }
  return attempt.calls.length > 0 && attempt.calls.every(({ answered }) => answered) ? "kept" : "untested";
}

/** `problems` are those of the app itself (rule 17). */
export function appResult(
  problems: readonly Problem[],
  capabilities: readonly CapabilityReport[],
): { result: Result; capabilities: CapabilityReport[] } {
  const has = (result: Result) => capabilities.some((report) => report.result === result);
  return {
    result: problems.length > 0 || has("failed") ? "failed" : has("untested") ? "untested" : "passed",
    capabilities: [...capabilities].sort((a, b) => (a.capability < b.capability ? -1 : 1)),
  };
}
