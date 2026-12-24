// Whether somebody can read the code who has only the code: with the words of the trade, names that are there once, and
// reasons in place of references to design documents. The reasons are in ADR 0002, in docs/decisions/adr/.
import { packageOf } from "../packages.ts";
import type { Result } from "../result.ts";
import { readCode } from "../source.ts";
import type { LinterFinding } from "./linter-report.ts";
import { type ExportedPlace, findingsIn, type ReadabilityProblem, type RuleName } from "./read-code.ts";

/** The folder of a package, or `scripts` or `tests`, with the rules that it does not follow yet. */
export type Unfinished = Readonly<Record<string, readonly RuleName[]>>;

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

const complicated = ({ file, line, message }: LinterFinding): ReadabilityProblem => ({
  rule: "complexity",
  file,
  line,
  message: `${message} Split this function by meaning.`,
});

function checkList(unfinished: Unfinished, areas: ReadonlySet<string>, open: ReadonlySet<string>): string[] {
  return Object.entries(unfinished).flatMap(([area, rules]) =>
    areas.has(area)
      ? rules
          .filter((rule) => !open.has(`${area} ${rule}`))
          .map((rule) => `${listFile}: ${area} follows the rule "${rule}" now. Take it out of the list.`)
      : [`${listFile}: there is no code in ${area}. Take it out of the list.`],
  );
}

/** `files` has the text of all code of the repository. `unfinished` can only get shorter: what is finished has to go. */
export function checkReadableCode(
  files: Record<string, string>,
  linter: readonly LinterFinding[],
  unfinished: Unfinished,
): Result {
  const findings = readCode(files, findingsIn);
  const problems = [
    ...findings.flatMap((finding) => ("problem" in finding ? [finding.problem] : [])),
    ...repeatedNames(findings.flatMap((finding) => ("exported" in finding ? [finding.exported] : []))),
    ...linter.filter(({ isTooComplicated }) => isTooComplicated).map(complicated),
  ];
  const isListed = ({ rule, file }: ReadabilityProblem) =>
    rule !== "ignores" && unfinished[areaOf(file)]?.includes(rule) === true;
  const known = problems.filter(isListed);
  const open = new Set(known.map(({ rule, file }) => `${areaOf(file)} ${rule}`));
  const areas = new Set(Object.keys(files).map(areaOf));
  return {
    problems: [
      ...problems
        .filter((problem) => !isListed(problem))
        .map(({ file, line, message }) => `${file}:${line}: ${message}`),
      ...checkList(unfinished, areas, open),
    ],
    note: `${known.length} places still to clean`,
    hints: linter
      .filter(({ isTooComplicated }) => !isTooComplicated)
      .map(({ file, line, message }) => `${file}:${line}: ${message} Is it still about one thing?`),
  };
}
