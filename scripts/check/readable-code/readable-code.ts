// Whether somebody can read the code who has only the code: with the words of the trade, names that are there once, and
// reasons in place of references to design documents. The reasons are in ADR 0002, in docs/decisions/adr/.
import { packageOf } from "../packages.ts";
import type { Result } from "../result.ts";
import { readCode } from "../source.ts";
import type { LinterFinding } from "./linter-report.ts";
import { type ExportedPlace, findingsIn, type ReadabilityProblem, type RuleName, ruleNames } from "./read-code.ts";

interface UnfinishedArea {
  /** What it does not follow yet, also in new code. */
  readonly rules: readonly RuleName[];
  /** How many of its functions are too complicated. The number has to be right, so it can only fall. */
  readonly complicated?: number;
}

/** By the folder of a package, or `scripts` or `tests`. */
export type Unfinished = Readonly<Record<string, UnfinishedArea>>;

const listFile = "scripts/check/readable-code/unfinished.ts";
const mostPlacesShown = 3;

export const areaOf = (file: string) => packageOf(file)?.folder ?? file.split("/")[0] ?? file;

/** What a test exports is only for the tests beside it, so two of them may have the same helper. */
const isForTests = (file: string) => /(?:^|\/)tests?\/|\.test\.ts$/u.test(file);

function repeatedNames(exported: readonly ExportedPlace[]): ReadabilityProblem[] {
  const places = Map.groupBy(
    exported.filter(({ file }) => !isForTests(file)),
    ({ name }) => name,
  );
  return [...places].flatMap(([name, all]) => {
    const files = [...new Map(all.map((place) => [place.file, place])).values()];
    return files.length === 1
      ? []
      : files.map((place) => {
          const others = files.filter((other) => other !== place).map(({ file, line }) => `${file}:${line}`);
          const shown = others.slice(0, mostPlacesShown).join(", ");
          const more = others.length > mostPlacesShown ? ` and ${others.length - mostPlacesShown} more` : "";
          const message = `"${name}" is exported by ${shown}${more} too. Give it a name that says which one it is.`;
          return { rule: "unique names" as const, file: place.file, line: place.line, message };
        });
  });
}

const placeOf = ({ file, line }: { file: string; line: number }) => `${file}:${line}`;

/** Each complicated function of an area that is not on the list. Otherwise only whether their number is the same. */
function checkComplicated(area: string, found: readonly LinterFinding[], allowed: number | undefined): string[] {
  if (allowed === undefined) {
    return found.map((finding) => `${placeOf(finding)}: ${finding.message} Split this function by meaning.`);
  }
  if (found.length > allowed) {
    const places = found.map(placeOf).join(", ");
    return [
      `${area} has ${found.length} complicated functions, and ${listFile} allows ${allowed}. ` +
        `Split the new one by meaning: ${places}`,
    ];
  }
  if (found.length === 0) {
    return [`${listFile}: ${area} has no complicated function now. Take "complicated" out of the list.`];
  }
  return found.length === allowed
    ? []
    : [
        `${listFile}: ${area} has ${found.length} complicated functions now. Write ${found.length} in place of ${allowed}.`,
      ];
}

function checkRules(area: string, rules: readonly RuleName[], problems: readonly ReadabilityProblem[]): string[] {
  return rules
    .filter((rule) => !problems.some((problem) => problem.rule === rule))
    .map((rule) => `${listFile}: ${area} follows the rule "${rule}" now. Take it out of the list.`);
}

function readAreas(files: Record<string, string>, linter: readonly LinterFinding[]) {
  const findings = readCode(files, findingsIn);
  const problems = [
    ...findings.flatMap((finding) => ("problem" in finding ? [finding.problem] : [])),
    ...repeatedNames(findings.flatMap((finding) => ("exported" in finding ? [finding.exported] : []))),
  ];
  const problemsByArea = Map.groupBy(problems, ({ file }) => areaOf(file));
  const complicated = linter.filter(({ isTooComplicated }) => isTooComplicated);
  const complicatedByArea = Map.groupBy(complicated, ({ file }) => areaOf(file));
  return [...new Set(Object.keys(files).map(areaOf))].sort().map((area) => ({
    area,
    problems: problemsByArea.get(area) ?? [],
    complicated: complicatedByArea.get(area) ?? [],
  }));
}

/** `files` has the text of all code of the repository. */
export function checkReadableCode(
  files: Record<string, string>,
  linter: readonly LinterFinding[],
  unfinished: Unfinished,
): Result {
  const areas = readAreas(files, linter);
  let left = 0;
  const refused = areas.flatMap(({ area, problems, complicated }) => {
    const { rules = [], complicated: allowed } = unfinished[area] ?? {};
    const isListed = ({ rule }: ReadabilityProblem) => rule !== "ignores" && rules.includes(rule);
    const open = problems.filter((problem) => !isListed(problem));
    left += problems.length - open.length + (allowed ?? 0);
    return [
      ...open.map((problem) => `${placeOf(problem)}: ${problem.message}`),
      ...checkRules(area, rules, problems),
      ...checkComplicated(area, complicated, allowed),
    ];
  });
  const gone = Object.keys(unfinished).filter((name) => !areas.some(({ area }) => area === name));
  return {
    problems: [...refused, ...gone.map((name) => `${listFile}: there is no code in ${name}. Take it out of the list.`)],
    note: `${left} places still to clean`,
    hints: linter
      .filter(({ isTooComplicated }) => !isTooComplicated)
      .map((finding) => `${placeOf(finding)}: ${finding.message} Is it still about one thing?`),
  };
}

/** The list that fits this code. For a copy of the repository that has only a part of its files. */
export function unfinishedIn(files: Record<string, string>, linter: readonly LinterFinding[]): Unfinished {
  const areas = readAreas(files, linter).map(({ area, problems, complicated }): [string, UnfinishedArea] => [
    area,
    {
      rules: ruleNames.filter((rule) => problems.some((problem) => problem.rule === rule)),
      ...(complicated.length > 0 && { complicated: complicated.length }),
    },
  ]);
  return Object.fromEntries(
    areas.filter(([, { rules, complicated }]) => rules.length > 0 || complicated !== undefined),
  );
}
