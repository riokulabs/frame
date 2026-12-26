// The report as a text for a person (RFC 33, the example).
import { inWords } from "@unpublished/kernel";
import { setupText } from "./make.ts";
import type { TestedSetup, TestReport } from "./test-report.ts";

/** Each part ends with a line break, and an empty line stands between two parts. */
export function showTestReport(report: TestReport): string {
  const { test, result, setups, tried, untested, problems, routesNotTried = 0, testsNotCompared = [] } = report;
  const isOfLeaks = test === "leaks";
  const width = Math.max(...setups.map((setup) => setupText(setup).length)) + 3;
  const head = [
    `${test}: ${result}`,
    ...setups.map((setup) => `  ${setupText(setup).padEnd(width)}${stateOf(setup)}`),
    ...(isOfLeaks ? [`  ${countsOf(tried)} tried`] : []),
    ...(routesNotTried > 0
      ? [`  ${counted(routesNotTried, "route")} not tried: only a test of yours can call them`]
      : []),
    ...testsNotCompared.map(
      ({ tests, inPart, why }) =>
        `  ${counted(tests, "test")} ${inPart ? "compared only in part" : "not compared"}: ${why}`,
    ),
  ];
  // In the test for leaks, each of them is a problem.
  const lines = isOfLeaks ? [] : untested.map(({ owner, name, why }) => `untested ${name} of ${owner}: ${why}`);
  return [
    ...[head, lines].filter((part) => part.length > 0).map((part) => `${part.join("\n")}\n`),
    ...problems.map((problem) => inWords("thing" in problem ? { ...problem, code: titleOf(problem) } : problem)),
  ].join("\n");
}

const stateOf = ({ tried, why }: TestedSetup) =>
  `${tried ? "tried" : "not tried"}${why === undefined ? "" : `: ${why}`}`;

const counted = (count: number, thing: string) => `${count} ${thing}${count === 1 ? "" : "s"}`;
const countsOf = ({ collections, relations, actions, requests }: TestReport["tried"]) =>
  `${counted(collections, "collection")}, ${counted(relations, "relation")}, ` +
  `${counted(actions, "action")} and ${counted(requests, "request")}`;

/** Such as `conformance.different: the author's tests`. */
const titleOf = ({ code, thing = "" }: { readonly code: string; readonly thing?: string }) =>
  `${code}: ${thing.slice(0, 1).toLowerCase()}${thing.slice(1)}`;
