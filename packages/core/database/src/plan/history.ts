// Reads the migrations of an app (RFC 18 rules 1 to 6, 8 and 9). No problem shows a value from a file as it is.
import { access, lstat, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { readJson, safeText, safeValue } from "@unpublished/contracts";
import { readCodeTexts, wrongCode } from "./code-files.ts";
import {
  type FinishedMigration,
  type History,
  hashOfMigration,
  type Migration,
  type MigrationProblem,
  type Outcome,
} from "./migration.ts";
import { findForged, findWithoutYes, withCheckedModel } from "./verify.ts";

const folderName = "migrations";
const nextName = "next.json";
const finishedName = /^(\d{14}-[a-z0-9-]{1,40})\.json$/;
/** A schema file has 20 at most, and lies a few levels deep in a migration. */
const maximumDepth = 40;

type FileRead = { ok: true; migration: Migration } | { ok: false; problems: readonly MigrationProblem[] };

const again = "Bring the file back from Git, or plan and finish again.";
const planAgain = "Repair it, or remove it and plan again.";
const invalid = (file: string, message: string, fix: string): MigrationProblem => ({
  ...{ code: "migration.invalid_file", message, where: [{ file }], fix },
});
const unreadable = (file: string, error: unknown) =>
  invalid(file, `This cannot be read (${(error as NodeJS.ErrnoException).code}).`, "Repair it, or allow reading it.");
const pathOf = (file: string) => `${folderName}/${safeText(file)}`;

/**
 * Everything in a history that this gives is checked, also what somebody else wrote. `mayCorrect` lets through code that was changed since,
 * for the command that writes down the new one.
 */
export async function readHistory(
  folder: string,
  { mayCorrect = false }: { readonly mayCorrect?: boolean } = {},
): Promise<Outcome<{ readonly history: History }>> {
  const names = await namesIn(folder);
  if (!Array.isArray(names)) {
    return { ok: false, problems: [names] };
  }
  const reads = await Promise.all(names.map(async (name) => ({ name, read: await readMigration(folder, name) })));
  const problems = reads.flatMap(({ read }) => (read.ok ? [] : read.problems));
  if (problems.length > 0) {
    return { ok: false, problems };
  }
  const all = reads.flatMap(({ name, read }) => (read.ok ? [{ name, migration: read.migration }] : []));
  const next = all.find(({ name }) => name === nextName)?.migration;
  const finished = all
    .filter(({ name }) => name !== nextName)
    .map(({ name, migration }) => ({ name: name.replace(/\.json$/, ""), migration }));
  const { texts, problems: unread } = await readCodeTexts(folder);
  const wrong = [...unread, ...wrongCode(finished, texts, { mayCorrect })];
  const checked = checkChain(withTexts(finished, texts), next);
  if (!checked.ok || wrong.length > 0) {
    return { ok: false, problems: checked.ok ? wrong : checked.problems };
  }
  const nextCode = texts.get("next");
  return nextCode === undefined ? checked : { ok: true, history: { ...checked.history, nextCode } };
}

type Checked = Outcome<{ readonly history: History }>;

const withTexts = (finished: Finished, texts: ReadonlyMap<string, string>): Finished =>
  finished.map((one) => {
    const code = texts.get(one.name);
    return code === undefined ? one : { ...one, code };
  });

function checkChain(finished: Finished, next?: Migration): Checked {
  const wrongStarts = findWrongStarts(finished);
  if (wrongStarts.length > 0) {
    return { ok: false, problems: wrongStarts };
  }
  const history = { finished: inOrder(finished), ...(next === undefined ? {} : { next }) };
  const forged = findForgedIn(history);
  return forged.length > 0 ? { ok: false, problems: forged } : { ok: true, history };
}

/** The same for the finished migrations that somebody hands over: a run believes no caller (RFC 19 rule 57). */
export function checkGiven({ finished }: History): Checked {
  const checked: Finished[number][] = [];
  const problems: MigrationProblem[] = [];
  const texts = new Map(finished.flatMap(({ name, code }) => (code === undefined ? [] : [[name, code] as const])));
  for (const { name, migration } of finished) {
    const read = checkContent(pathOf(`${name}.json`), { ...migration }, true);
    if (read.ok) {
      checked.push({ name, migration: read.migration });
    } else {
      problems.push(...read.problems);
    }
  }
  problems.push(...wrongCode(checked, texts));
  return problems.length > 0 ? { ok: false, problems } : checkChain(withTexts(checked, texts));
}

/** Of the first file that is wrong: those after it build on it. */
function findForgedIn({ finished, next }: History): MigrationProblem[] {
  for (const [at, { name, migration }] of finished.entries()) {
    const file = { file: pathOf(`${name}.json`), migration };
    const problems = findForged(file, finished[at - 1]?.migration, again);
    const found = problems.length > 0 ? problems : findWithoutYes(file, again);
    if (found.length > 0) {
      return found;
    }
  }
  const last = finished.at(-1)?.migration;
  // A plan that follows another migration is no use any more: `finishMigration` refuses it.
  return next === undefined || next.after !== (last?.hash ?? null)
    ? []
    : findForged({ file: pathOf(nextName), migration: next }, last, planAgain);
}

/** The JSON files in the folder. Without the folder there are none, but only if nothing hides it. */
async function namesIn(folder: string): Promise<string[] | MigrationProblem> {
  try {
    if (!(await lstat(join(folder, folderName))).isDirectory()) {
      return invalid(folderName, "This is no ordinary folder.", "Put a folder in its place.");
    }
    const names = await readdir(join(folder, folderName));
    return names.filter((name) => /\.json$/i.test(name) && !name.startsWith(".")).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      return unreadable(folderName, error);
    }
    return access(folder).then(
      () => [],
      (missing) => unreadable(".", missing),
    );
  }
}

async function readMigration(folder: string, name: string): Promise<FileRead> {
  const file = pathOf(name);
  const failed = (problem: MigrationProblem): FileRead => ({ ok: false, problems: [problem] });
  if (name !== nextName && !finishedName.test(name)) {
    const fix = 'Name it like "20261222103000-due-dates.json", or move it out of migrations.';
    return failed(invalid(file, "No migration has a name like this.", fix));
  }
  let bytes: Uint8Array;
  try {
    // To open a pipe would never end.
    if (!(await lstat(join(folder, folderName, name))).isFile()) {
      return failed(invalid(file, "This is no ordinary file.", "Put an ordinary file in its place."));
    }
    bytes = await readFile(join(folder, folderName, name));
  } catch (error) {
    return failed(unreadable(file, error));
  }
  return readContent(file, bytes, name !== nextName);
}

const notJson = {
  encoding: "is not UTF-8",
  syntax: "is not JSON",
  depth: `opens more than ${maximumDepth} levels inside each other`,
};

function readContent(file: string, bytes: Uint8Array, isFinished: boolean): FileRead {
  const failed = (problem: MigrationProblem): FileRead => ({ ok: false, problems: [problem] });
  const fix = isFinished ? again : planAgain;
  const json = readJson(bytes, maximumDepth);
  if (!json.ok) {
    return failed(invalid(file, `Line ${json.line} ${notJson[json.reason]}.`, fix));
  }
  const { value, repeated } = json;
  if (!isObject(value)) {
    return failed(invalid(file, "The file has to hold an object.", fix));
  }
  if (repeated.length > 0) {
    return failed(invalid(file, "A name stands more than once in the same object.", fix));
  }
  return checkContent(file, value, isFinished);
}

function checkContent(file: string, value: Record<string, unknown>, isFinished: boolean): FileRead {
  const failed = (problem: MigrationProblem): FileRead => ({ ok: false, problems: [problem] });
  const fix = isFinished ? again : planAgain;
  if (typeof value.format === "number" && value.format > 1) {
    const message = `The format is ${safeValue(value.format)}. A newer version of the framework wrote this file.`;
    return failed(invalid(file, message, "Update the framework."));
  }
  if (holdsTooLarge(value)) {
    return failed(invalid(file, "A number in it is too large.", fix));
  }
  const mistake = mistakeIn(value, isFinished);
  if (mistake !== undefined) {
    return failed(invalid(file, mistake, fix));
  }
  const migration = value as unknown as Migration;
  if (isFinished && migration.hash !== hashOfMigration(migration)) {
    const message = "This finished migration was changed: its content does not fit its hash.";
    return failed({ code: "migration.changed", message, where: [{ file }], fix });
  }
  return withCheckedModel({ file, migration }, fix);
}

/** Such as `1e999`. The hash takes it for `null`. */
const holdsTooLarge = (value: unknown): boolean =>
  typeof value === "number"
    ? !Number.isFinite(value)
    : typeof value === "object" && value !== null && Object.values(value).some(holdsTooLarge);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown) => typeof value === "string";

/** [the name, what it has to be, whether it is that] in the order of rule 3 */
const parts: readonly (readonly [string, string, (value: unknown) => boolean])[] = [
  ["after", "a hash or null", (value) => value === null || isText(value)],
  ["changes", "a list", Array.isArray],
  ["adopted", "a list", Array.isArray],
  ["packages", "an object of texts", (value) => isObject(value) && Object.values(value).every(isText)],
  ["model", "an object", isObject],
  ["hidden", "a list", Array.isArray],
];
const finishedParts: typeof parts = [...parts, ["hash", "a text", isText]];
/** Absent where no disabled plugin left a field (RFC 49 rule 21). */
const mayBeAbsent: typeof parts = [["hiddenFields", "a list", Array.isArray]];

const isRef = (value: unknown) =>
  isObject(value) && isText(value.owner) && isText(value.id) && Object.keys(value).length === 2;
const isCodeField = (value: unknown) =>
  isObject(value) &&
  isRef(value.collection) &&
  isRef(value.field) &&
  Array.isArray(value.from) &&
  value.from.every(isRef);
/** Only in a finished file, and only with code. Whether it fits the migration is looked at later. */
const ofCode: typeof parts = [
  [
    "code",
    "the hash and the fields of the code",
    (value) =>
      isObject(value) && isText(value.hash) && Array.isArray(value.fields) && value.fields.every(isCodeField),
  ],
];

function mistakeIn(content: Record<string, unknown>, isFinished: boolean): string | undefined {
  if (!Object.hasOwn(content, "format")) {
    return '"format" is missing.';
  }
  if (content.format !== 1) {
    return `The format is ${safeValue(content.format)}. This version of the framework reads the format 1.`;
  }
  const expected = isFinished ? finishedParts : parts;
  const missing = expected.find(([name]) => !Object.hasOwn(content, name));
  if (missing !== undefined) {
    return `"${missing[0]}" is missing.`;
  }
  const optional = isFinished ? [...mayBeAbsent, ...ofCode] : mayBeAbsent;
  const there = [...expected, ...optional.filter(([name]) => Object.hasOwn(content, name))];
  const unknown = Object.keys(content).find((name) => name !== "format" && !there.some(([known]) => known === name));
  if (unknown !== undefined) {
    return `No ${safeValue(unknown)} belongs here.`;
  }
  const wrong = there.find(([name, , fits]) => !fits(content[name]));
  return wrong && `"${wrong[0]}" has to be ${wrong[1]}.`;
}

type Finished = readonly FinishedMigration[];

/** Rule 8. */
function findWrongStarts(finished: Finished): MigrationProblem[] {
  const hashes = new Set<string | null | undefined>([null, ...finished.map(({ migration }) => migration.hash)]);
  const whereOf = (some: Finished) => some.map(({ name }) => ({ file: `${folderName}/${name}.json` }));
  return [...Map.groupBy(finished, ({ migration }) => migration.after)].flatMap(
    ([after, starts]): MigrationProblem[] => {
      const code = "migration.wrong_start";
      const names = starts.map(({ name }) => name).join(", ");
      if (starts.length > 1) {
        const message = `These migrations start from the same one: ${names}.`;
        return [{ code, message, where: whereOf(starts), fix: "Take one of these files away, and plan again." }];
      }
      const fix = "Bring the missing file back from Git, or take this one away and plan again.";
      return hashes.has(after)
        ? []
        : [{ code, message: `The migration before ${names} is not there.`, where: whereOf(starts), fix }];
    },
  );
}

/** Each has its own `after`, and all of these are there. So they are one chain. */
function inOrder(finished: Finished): Finished {
  const byStart = new Map(finished.map((one) => [one.migration.after, one]));
  const ordered: Finished[number][] = [];
  for (let one = byStart.get(null); one !== undefined; one = byStart.get(one.migration.hash ?? null)) {
    ordered.push(one);
  }
  return ordered;
}
