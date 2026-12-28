// Checks a migration that somebody else may have written: a right hash proves nothing about them (RFC 18 rules 31, 32,
// RFC 49 rule 26).
import { isDeepStrictEqual } from "node:util";
import { checkModel } from "@unpublished/schema";
import type { Change } from "./compare.ts";
import { differenceSince, ownersIn } from "./difference.ts";
import { findOpen, nameOf } from "./losses.ts";
import type { Adopted, Migration, MigrationProblem, Outcome } from "./migration.ts";
import { isRecordedRight } from "./record-code.ts";

/** Enough to see what is wrong. A prepared file could have thousands. */
const mostShown = 10;

export interface MigrationFile {
  readonly file: string;
  readonly migration: Migration;
}

const invalid = (file: string, message: string, fix: string, place?: string): MigrationProblem => ({
  ...{ code: "migration.invalid_file", message, where: [{ file, ...(place === undefined ? {} : { place }) }], fix },
});

/** Gives the file with a model that is safe to use and to show. This comes first: later problems name what is in it. */
export function withCheckedModel({ file, migration }: MigrationFile, fix: string): Outcome<MigrationFile> {
  const checked = checkModel(migration.model, migration.hidden, migration.hiddenFields);
  if (checked.ok) {
    const { model, further, hiddenFields } = checked;
    const ofFields = migration.hiddenFields === undefined ? {} : { hiddenFields };
    return { ok: true, file, migration: { ...migration, model, hidden: further, ...ofFields } };
  }
  const problems = checked.problems
    .slice(0, mostShown)
    .map(({ message, where }) => invalid(file, message, fix, where[0]?.place));
  return { ok: false, problems };
}

/** `before` is the migration that this one follows. Both have a checked model. */
export function findForged(
  { file, migration }: MigrationFile,
  before: Migration | undefined,
  fix: string,
): MigrationProblem[] {
  const failed = (message: string) => [invalid(file, message, fix)];
  const { model, hidden, packages, changes, adopted } = migration;
  const plugins = [...ownersIn(model.collections)].filter((owner) => owner !== "app");
  const nameless = plugins.find((owner) => !Object.hasOwn(packages, owner));
  if (nameless !== undefined) {
    return failed(`"packages" does not say which package ${nameless} comes from.`);
  }
  const disabled = disabledIn(migration);
  const both = plugins.find((owner) => disabled.has(owner));
  if (both !== undefined) {
    return failed(`The plugin ${both} has something in "model" and something hidden. It is either enabled or not.`);
  }
  const expected = differenceSince(before, model, enabledIn(migration, before));
  if (!expected.ok) {
    return expected.problems.map(({ message, where }) => invalid(file, message, fix, where[0]?.place));
  }
  if (!isDeepStrictEqual(expected.hidden, hidden)) {
    return failed('"hidden" is not what the plugins that are not enabled left.');
  }
  if (!isDeepStrictEqual(expected.hiddenFields, migration.hiddenFields)) {
    return failed('"hiddenFields" is not what the plugins that are not enabled left.');
  }
  if (!isDeepStrictEqual(expected.packages, packages)) {
    return failed('"packages" is not that of the plugins with a collection.');
  }
  if (!isDeepStrictEqual(expected.adopted, adopted.map(withoutYes))) {
    return failed('"adopted" does not say which plugins come from another package now.');
  }
  const others = findOtherChanges(expected.changes, changes);
  if (others.length === 0 && !isRecordedRight(migration, before)) {
    return failed('"code" names fields that no code of this migration can work out.');
  }
  return others.flatMap(failed).slice(0, mostShown);
}

/** Rule 32, for a finished file. What is open in `next.json` is a question for `finishMigration`. */
export const findWithoutYes = ({ file, migration }: MigrationFile, fix: string): MigrationProblem[] =>
  findOpen(migration)
    .slice(0, mostShown)
    .map((one) => ({ ...one, where: one.where.map((place) => ({ ...place, file })), fix }));

const disabledIn = ({ hidden, hiddenFields = [] }: Migration): ReadonlySet<string> =>
  new Set([...hidden, ...hiddenFields.map(({ field }) => field)].map(({ owner }) => owner));

/** Whoever has something hidden is not enabled. Of the others, each that had or has something is. */
function enabledIn(migration: Migration, before: Migration | undefined): Migration["packages"] {
  const { packages, adopted } = migration;
  const disabled = disabledIn(migration);
  const removed = adopted
    .filter(isObject)
    .filter(({ to }) => typeof to === "string")
    .map(({ key, to }) => [key, to]);
  const all: Migration["packages"] = { ...before?.packages, ...Object.fromEntries(removed), ...packages };
  return Object.fromEntries(Object.entries(all).filter(([key]) => !disabled.has(key)));
}

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const withoutYes = (one: Adopted): unknown => {
  if (!isObject(one)) {
    return one;
  }
  const { confirmed: _, ...others } = one;
  return others;
};

/** `cost` and `runs` may come from another version of the framework, which knew another way. */
const identity = ({ confirmed: _, cost: __, runs: ___, fill: ____, ...others }: Change) => others;

/** A person may add a fill value, but not put another in the place of a first state. */
const hasRightFill = (expected: Change, { fill }: Change) =>
  expected.fill === undefined
    ? fill === undefined || (expected.change === "require" && expected.to === true)
    : isDeepStrictEqual(expected.fill, fill);

/** What the changes of a file do not say, or say in another way than they should. */
function findOtherChanges(expected: readonly Change[], given: readonly Change[]): string[] {
  const wrong = expected.flatMap((change, at) => {
    const one = given[at];
    return isObject(one) && isDeepStrictEqual(identity(change), identity(one)) && hasRightFill(change, one)
      ? []
      : [`Entry ${at + 1} of "changes" has to be "${nameOf(change)}", with its values.`];
  });
  return given.length <= expected.length
    ? wrong
    : [
        ...wrong,
        `"changes" has ${given.length} entries, but ${expected.length} things differ from the migration before.`,
      ];
}
