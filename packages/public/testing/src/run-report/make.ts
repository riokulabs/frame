// Makes the report from what a run found (RFC 33 rules 35, 44, 46 and 47).
import { isDeepStrictEqual } from "node:util";
import { safeText, safeValue } from "@unpublished/contracts";
import type { AppProblem } from "@unpublished/runtime";
import { escaped, type Hiding, hiding } from "./hide.ts";
import type { TestCode, TestedSetup, TestProblem, TestReport } from "./test-report.ts";

type Setup = Pick<TestedSetup, "name" | "version">;

/** Where it was found. By these, the problems are sorted. */
interface Place {
  readonly file?: string;
  readonly test?: string;
  /** The number of the call in the test. */
  readonly call?: number;
  readonly owner?: string;
  readonly name?: string;
}

/** What was sent and answered stands here as it was. This file makes the texts, so that nothing is cut before it is hidden. */
interface Finding extends Place, Omit<TestProblem, "message" | "code"> {
  /** What is wrong, in one line. */
  readonly says: string;
  readonly sent?: unknown;
}
export interface Difference extends Finding {
  readonly code: Exclude<TestCode, "leak.found">;
  readonly answers?: readonly (Setup & { readonly answer: unknown })[];
}
/** It has no answers, because one of them holds what nobody else may see. */
export interface Leak extends Finding {
  readonly code: "leak.found";
  /** From `placeOfDifference`. In `sent`, each value of the other workspace has to be one of `ofOther`. */
  readonly differsAt: string;
}
/** Stands in what was sent in place of a value of this workspace. Whoever makes the request knows where it put one. */
export const ofOther = { Acme: Symbol("of Acme"), Birch: Symbol("of Birch") } as const;

export interface OfApp extends Place {
  readonly problem: AppProblem;
}

/** In the test for leaks, each entry of `untested` also needs its `leak.untested` in `found`. */
export interface RunFacts
  extends Pick<TestReport, "test" | "tried" | "untested" | "routesNotTried" | "testsNotCompared"> {
  /** `counts`: when it was not tried, the result is untested. */
  readonly setups: readonly (TestedSetup & { readonly counts: boolean })[];
  readonly found: readonly (Difference | Leak | OfApp)[];
  /** The passwords of the setups, and each secret of the settings. */
  readonly secrets: readonly string[];
}

/** The same facts in another order give the same report. */
export function makeTestReport(facts: RunFacts): TestReport {
  const { test, tried, untested, setups, found, secrets, routesNotTried = 0, testsNotCompared = [] } = facts;
  const { text, value } = hiding(secrets);
  const problems = found
    .map((one) => ({ place: placeIn(one, text), problem: problemOf(one, { text, value }) }))
    .sort((a, b) => byPlace(a.place, b.place) || byText(JSON.stringify(a.problem), JSON.stringify(b.problem)))
    .map(({ problem }) => problem);
  return {
    test,
    result: resultOf({ test, tried, untested, setups }, problems),
    setups: setups
      .map(({ counts: _, why, ...setup }) => ({ ...setup, ...(why === undefined ? {} : { why: oneLine(text(why)) }) }))
      .sort(bySetup),
    tried,
    untested: untested
      .map(({ owner, name, why }) => ({
        ...{ owner: safeText(text(owner)), name: safeText(text(name)), why: oneLine(text(why)) },
      }))
      .sort((a, b) => byText(a.owner, b.owner) || byText(a.name, b.name) || byText(a.why, b.why)),
    ...(routesNotTried > 0 && { routesNotTried }),
    ...(testsNotCompared.length > 0 && { testsNotCompared }),
    problems,
  };
}

function resultOf(
  { test, tried, untested, setups }: Omit<RunFacts, "found" | "secrets">,
  problems: TestReport["problems"],
): TestReport["result"] {
  // This one only says that nothing was tried (rule 6). For a leak, an action that was not tried is a failure (rule 43).
  if (problems.some(({ code }) => code !== "test.no_setup") || (test === "leaks" && untested.length > 0)) {
    return "failed";
  }
  const isWhole =
    problems.length === 0 &&
    untested.length === 0 &&
    setups.some((setup) => setup.tried) &&
    setups.every((setup) => setup.tried || !setup.counts) &&
    Object.values(tried).some((count) => count > 0);
  return isWhole ? "passed" : "untested";
}

function problemOf(found: Difference | Leak | OfApp, { text, value }: Hiding): TestProblem | AppProblem {
  if ("problem" in found) {
    return { ...(value(found.problem) as AppProblem), code: found.problem.code } as AppProblem;
  }
  const { code, thing, says, where, fix, file, test, call, sent } = found;
  const shown = (what: unknown) => text(inOneLine(value(what)));
  const at = [
    ...(file === undefined ? [] : [safeText(text(file))]),
    ...(test === undefined ? [] : [safeValue(text(test))]),
    ...(call === undefined ? [] : [`call ${call}`]),
  ];
  const lines = [
    oneLine(text(says)),
    ...(at.length === 0 ? [] : [`Test: ${at.join(", ")}`]),
    ...("sent" in found ? [`Sent: ${shown(sent)}`] : []),
    ...("differsAt" in found ? [`The answers differ at: ${oneLine(text(found.differsAt))}`] : []),
    ...("answers" in found ? [...(found.answers ?? [])].sort(bySetup) : []).map(
      ({ answer, ...setup }) => `${setupText(setup)}: ${shown(answer)}`,
    ),
  ];
  return {
    ...{ code, message: lines.join("\n"), where: where.map((place) => oneLine(text(place))), fix: oneLine(text(fix)) },
    ...(thing === undefined ? {} : { thing }),
  };
}

export const setupText = ({ name, version }: Setup): string => (version === undefined ? name : `${name} ${version}`);

/** Without a line break, or another sign that hides something or changes what stands around it. */
const oneLine = (text: string) => escaped(text, /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu);

const longest = 2_000;
/** Such as `{ "rentals": [1, 2] }`. */
function inOneLine(value: unknown): string {
  const text = spaced(value);
  return text.length > longest ? `${text.slice(0, longest)}...` : text;
}
function spaced(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(spaced).join(", ")}]`;
  }
  if (typeof value === "symbol") {
    return `[${value.description}]`; // Without quotation marks, so it is no text that was sent.
  }
  if (typeof value !== "object" || value === null) {
    return safeValue(value);
  }
  const entries = Object.entries(value).map(([name, entry]) => `${safeValue(name)}: ${spaced(entry)}`);
  return entries.length === 0 ? "{}" : `{ ${entries.join(", ")} }`;
}

const placeIn = ({ file = "", test = "", call = 0, owner = "", name = "" }: Place, hide: Hiding["text"]) => ({
  ...{ file: hide(file), test: hide(test), call, owner: hide(owner), name: hide(name) },
});
const byPlace = (a: Required<Place>, b: Required<Place>) =>
  byText(a.file, b.file) ||
  byText(a.test, b.test) ||
  a.call - b.call ||
  byText(a.owner, b.owner) ||
  byText(a.name, b.name);
/** The same on every computer, whatever its language. */
const byText = (a: string, b: string) => Number(a > b) - Number(a < b);

const servers = ["postgres", "mariadb", "galera"];
const inNumbers = new Intl.Collator("en", { numeric: true });
const bySetup = (a: TestedSetup | Setup, b: TestedSetup | Setup) =>
  servers.indexOf(a.name) - servers.indexOf(b.name) ||
  inNumbers.compare(a.version ?? "", b.version ?? "") ||
  byText(JSON.stringify(a), JSON.stringify(b));

/**
 * Where two answers differ first, such as `rentals[0].name`. It names a field only if both have it, because the name of
 * one that only one of them has can be data of the other workspace.
 */
export function placeOfDifference(one: unknown, other: unknown): string {
  const steps = stepsToDifference(one, other);
  const place = steps.map((step) => (typeof step === "number" ? `[${step}]` : `.${safeText(step)}`)).join("");
  return place === "" ? "the whole answer" : place.replace(/^\./, "");
}
function stepsToDifference(one: unknown, other: unknown): (string | number)[] {
  if (!isHolder(one) || !isHolder(other) || Array.isArray(one) !== Array.isArray(other)) {
    return [];
  }
  const step = Object.keys(one).find(
    (name) => Object.hasOwn(other, name) && !isDeepStrictEqual(one[name], other[name]),
  );
  return step === undefined
    ? []
    : [Array.isArray(one) ? Number(step) : step, ...stepsToDifference(one[step], other[step])];
}
const isHolder = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null;
