// Planning a migration (RFC 18). This is what the rest of the package uses.
import { isDeepStrictEqual } from "node:util";
import type { Model } from "@unpublished/schema";
import type { Change } from "./compare.ts";
import { required } from "./cost.ts";
import { differenceSince, nothingStored } from "./difference.ts";
import { isFromPlugin, type LeftBehind, leftBehindIn } from "./hidden-fields.ts";
import { readHistory } from "./history.ts";
import { type Answers, giveAnswers } from "./losses.ts";
import type { Adopted, CodeField, Migration, MigrationProblem, Outcome } from "./migration.ts";
import { namesInUse, storedNames } from "./names.ts";
import { tooLargeAlone, tooLargeTogether } from "./sizes.ts";
import { type DescribeCode, recordCode } from "./record-code.ts";
import { removeUnfinished, unfinishedName, writeMigration } from "./write.ts";

export { beginCode, writeUnfinishedTypes } from "./write.ts";

export {
  type Change,
  type ChangeKind,
  type ChangeRef,
  type Comparison,
  compareModels,
  type Stored,
  type UnsupportedChange,
} from "./compare.ts";
export type { Cost } from "./cost.ts";
export { checkHistory, type FinishOptions, finishMigration, type MigrationFinished } from "./finish.ts";
export { entriesAnew, entriesGone, type TakeEntry } from "./given-out.ts";
export { isFromPlugin, type LeftBehind, storedCollections } from "./hidden-fields.ts";
export { checkGiven, readHistory } from "./history.ts";
export { lateUniqueIn, lateUniqueSince } from "./late-unique.ts";
export { type Answers, findOpen } from "./losses.ts";
export type {
  Adopted,
  CodeField,
  History,
  Migration,
  MigrationCode,
  MigrationProblem,
  Outcome,
  RecordedCode,
} from "./migration.ts";
export { type NameInUse, namesInUse, type Past, storedNames } from "./names.ts";
export type { CodeAnswers, DescribeCode, NamedChange } from "./record-code.ts";
export { type TooLarge, tooLargeTogether, tooLargeWith } from "./sizes.ts";

/**
 * Writes what changes since the last finished migration into `next.json`, or removes that file if nothing does.
 * `packages` has the key and the package of every enabled plugin. `leftBehind` is there if a plugin adds a field beside
 * those that disabled ones left. Throws if the file cannot be written.
 */
export async function planMigration(
  folder: string,
  model: Model,
  packages: Readonly<Record<string, string>>,
  answers: Answers = {},
): Promise<Outcome<{ readonly migration?: Migration; readonly leftBehind?: readonly LeftBehind[] }>> {
  const read = await readHistory(folder);
  if (!read.ok) {
    return read;
  }
  const { finished, next } = read.history;
  const last = finished.at(-1)?.migration;
  const difference = differenceSince(last, model, packages);
  const names = storedNames(read.history);
  const problems = [
    ...(difference.ok ? [] : difference.problems),
    ...namesInUse(read.history, model),
    ...tooLargeAlone(model, names),
    ...tooLargeTogether(last ?? nothingStored, model, names),
  ];
  if (!difference.ok || problems.length > 0) {
    return { ok: false, problems };
  }
  const answered = giveAnswers(
    {
      format: 1,
      after: last?.hash ?? null,
      changes: difference.changes.map((change) => withAnswers(change, next?.changes ?? [])),
      adopted: difference.adopted.map((one) => ({ ...one, ...yesIn(next?.adopted ?? [], one) })),
      packages: difference.packages,
      model,
      hidden: difference.hidden,
      ...(difference.hiddenFields === undefined ? {} : { hiddenFields: difference.hiddenFields }),
    },
    answers,
  );
  if (!answered.ok) {
    return answered;
  }
  if (difference.changes.length === 0 && difference.adopted.length === 0) {
    await removeUnfinished(folder);
    return { ok: true };
  }
  const migration = await writeMigration(folder, unfinishedName, answered.migration);
  const leftBehind = leftBehindIn(gettingAdded(migration.changes), migration.hiddenFields ?? []);
  return { ok: true, migration, ...(leftBehind.length === 0 ? {} : { leftBehind }) };
}

/**
 * What the code beside the plan works out, by the names in the code. Without a file, nothing. What still needs a yes stands in `problems`
 * beside it, because `finishMigration` is the one that takes it.
 */
export async function describePlannedCode(
  folder: string,
  describe: DescribeCode,
): Promise<{ readonly fields: readonly CodeField[]; readonly problems: readonly MigrationProblem[] }> {
  const read = await readHistory(folder);
  if (!read.ok) {
    return { fields: [], problems: read.problems };
  }
  const { finished, next, nextCode: text } = read.history;
  if (text === undefined) {
    return { fields: [], problems: [] };
  }
  const file = `migrations/${unfinishedName}.ts`;
  if (next === undefined) {
    const message = "Nothing changed in the schema, so this code has no field to work out.";
    const fix = "add the field to the schema and plan again, or remove the code.";
    return { fields: [], problems: [{ code: "migration.invalid_code", message, where: [{ file }], fix }] };
  }
  const described = await describe({ file, text });
  if (!described.ok) {
    return { fields: [], problems: described.problems };
  }
  const given = { file, text, changes: described.changes };
  const before = finished.at(-1)?.migration;
  const recorded = recordCode(next, before, given);
  if (recorded.ok) {
    return { fields: recorded.code.fields, problems: [] };
  }
  const everyYes = next.changes.flatMap(({ collection, field, change }) =>
    field === undefined ? [] : [{ collection, field, change }],
  );
  const withYes = recordCode(next, before, given, { confirm: everyYes });
  return { fields: withYes.ok ? withYes.code.fields : [], problems: recorded.problems };
}

/** The collections that get a new field from a plugin. */
const gettingAdded = (changes: readonly Change[]) =>
  changes
    .filter(({ change, collection, field, part }) => {
      const isNewField = change === "add" && field !== undefined && part === undefined;
      return isNewField && isFromPlugin(field, collection);
    })
    .map(({ collection }) => collection);

/** What says which change it is. With another value it is another change, and needs a new answer. */
const identity = ({ collection, field, part, change, from, to, loss }: Change) => ({
  ...{ collection, field, part, change, from, to, loss },
});

/** Somebody may have written anything into the old plan. */
const sameIn = <T extends object>(old: readonly T[], one: T, identityOf: (one: T) => object): T | undefined =>
  old.find((was) => typeof was === "object" && was !== null && isDeepStrictEqual(identityOf(was), identityOf(one)));

const confirmed = (was: { readonly confirmed?: unknown } | undefined) =>
  was?.confirmed === true ? ({ confirmed: true } as const) : {};

const yesIn = (old: readonly Adopted[], one: Adopted) =>
  confirmed(sameIn(old, one, ({ key, from, to }) => ({ key, from, to })));

/** Rule 15. A change that already has a fill value keeps its own. */
function withAnswers(change: Change, old: readonly Change[]): Change {
  const was = sameIn(old, change, identity);
  const takesFill = change.change === "require" && change.to === true && change.fill === undefined;
  return {
    ...change,
    ...(change.loss ? confirmed(was) : {}),
    ...(takesFill && was?.fill !== undefined ? { ...required(true, true), fill: was.fill } : {}),
  };
}
