// The file of `--answers`: a yes for each loss, and fill values (RFC 26 rule 36, RFC 18 rules 23 to 26 and 30).
import { readJson } from "@unpublished/contracts";
import type { Answers } from "@unpublished/database";
import { quoted, readOrdinary } from "@unpublished/kernel";
import type { CliProblem } from "./answer.ts";

const mostLevels = 20;

type Check = (value: unknown) => boolean;
const isText: Check = (value) => typeof value === "string";
const isAnything: Check = () => true;

/** Nothing else may stand there: a yes with a wrong name in it could count for more than it says. */
const object =
  (needed: Readonly<Record<string, Check>>, others: Readonly<Record<string, Check>> = {}): Check =>
  (value) => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return false;
    }
    const checks = { ...others, ...needed };
    return (
      Object.keys(needed).every((name) => Object.hasOwn(value, name)) &&
      Object.entries(value).every(([name, one]) => Object.hasOwn(checks, name) && checks[name]?.(one))
    );
  };
const listOf =
  (check: Check): Check =>
  (value) =>
    Array.isArray(value) && value.every(check);

const ref = object({ owner: isText, id: isText });
const areAnswers = object(
  {},
  {
    confirm: listOf(object({ change: isText, collection: ref }, { field: ref, part: isText })),
    adopt: listOf(object({ key: isText, to: isText })),
    fill: listOf(object({ collection: ref, field: ref, value: isAnything })),
  },
);

/** `path` begins at the present folder. */
export async function readAnswers(
  path: string,
): Promise<{ ok: true; answers: Answers } | { ok: false; problem: CliProblem }> {
  const read = await readOrdinary(path, { mayBeLink: true });
  if (!read.ok) {
    const why = read.reason === "absent" ? "is not there" : `cannot be read: ${reasonOf(read)}`;
    return wrong(`The file ${quoted(path)} ${why}.`, "name a file with the answers.");
  }
  const json = readJson(read.bytes, mostLevels);
  if (!json.ok || json.repeated.length > 0 || !areAnswers(json.value)) {
    const what = json.ok ? "does not hold answers to a plan" : "holds no JSON";
    const fix =
      'write {"confirm": [...], "adopt": [...], "fill": [...]}. "result.needed" of the plan with --json has what is missing.';
    return wrong(`The file ${quoted(path)} ${what}.`, fix);
  }
  return { ok: true, answers: json.value as Answers };
}

const reasonOf = (read: { reason: string; code?: string }) => read.code ?? read.reason;

const wrong = (message: string, fix: string): { ok: false; problem: CliProblem } => ({
  ok: false,
  problem: { code: "cli.invalid_value", where: ["command line: --answers"], message, fix },
});
