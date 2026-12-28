// The code that works out new fields of each record while a migration runs: which fields it may name, and what the file of the migration
// keeps of it. The code itself is only ever loaded in a process of its own, so what it names comes in here as data.
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { safeText } from "@unpublished/contracts";
import { type Collection, type Field, listOf, type Ref } from "@unpublished/schema";
import type { ChangeRef } from "./compare.ts";
import { storedCollections } from "./hidden-fields.ts";
import type { CodeField, Migration, MigrationCode, MigrationProblem, Outcome, RecordedCode } from "./migration.ts";

/** What the code says of itself, by the names of the fields. */
export interface NamedChange {
  readonly collection: string;
  readonly from: readonly string[];
  readonly to: readonly string[];
}
export interface GivenCode {
  /** From the folder of the app, for the problems. */
  readonly file: string;
  readonly text: string;
  readonly changes: readonly NamedChange[];
}
/** Loads the code where it can do nothing else, and gives what it names. */
export type DescribeCode = (
  code: Pick<GivenCode, "file" | "text">,
) => Promise<Outcome<{ readonly changes: readonly NamedChange[] }>>;

export interface CodeAnswers {
  /** A yes for a new field that does not count as personal, although it gets something that does. */
  readonly confirm?: readonly ChangeRef[];
  /** What the file says of the code that is corrected now. */
  readonly known?: RecordedCode;
}

/** The same with the line ends of Windows, which Git may write. */
export const hashOfCode = (text: string): string =>
  `sha256:${createHash("sha256").update(text.replace(/\r\n?/gu, "\n")).digest("hex")}`;

const possible: ReadonlySet<string> = new Set<Field["type"]>([
  "string",
  "text",
  "integer",
  "decimal",
  "money",
  "boolean",
  "date",
  "datetime",
  "enum",
]);
const isSame = (one: Ref, other: Ref) => one.owner === other.owner && one.id === other.id;
const refOf = ({ owner, id }: Ref): Ref => ({ owner, id });
const isFor = (ref: { readonly collection: Ref; readonly field?: Ref }, collection: Ref, field: Ref) =>
  isSame(ref.collection, collection) && ref.field !== undefined && isSame(ref.field, field);

/** For whoever shows it, or looks who may read it. */
export interface WorkedOutBy {
  readonly collection: Ref & { readonly name: string };
  readonly field: Ref & { readonly name: string };
  /** With the names from before the migration. */
  readonly from: readonly (Ref & { readonly name: string })[];
}
export interface CodeRecorded {
  readonly code: RecordedCode;
  readonly workedOut: readonly WorkedOutBy[];
}

/** One field of `to`, with all that is known of it. */
interface NewField {
  readonly collection: Collection;
  readonly field: Field;
  readonly from: readonly Field[];
  /** Those of `from` that count as personal before this migration or after it. */
  readonly personal: readonly Field[];
}

/** Without the mark, nobody has decided, and a field counts as personal. A state never does. */
const isPersonal = ({ personal, type }: Field) => personal ?? type !== "state";

/**
 * Finds the fields that the code names, or says what is wrong with them. `before` is the migration that this one follows. A corrected
 * code may read other fields, and never works out other ones.
 */
export function recordCode(
  migration: Migration,
  before: Migration | undefined,
  { file, text, changes }: GivenCode,
  { confirm = [], known }: CodeAnswers = {},
): Outcome<CodeRecorded> {
  const problemAt = (code: MigrationCode, message: string, fix: string, place?: string): MigrationProblem => ({
    code,
    message,
    where: [{ file, ...(place !== undefined && { place }) }],
    fix,
  });
  const yesFor = ({ collection, field }: NewField): ChangeRef => ({
    collection: refOf(collection),
    field: refOf(field),
    change: "add",
  });
  const invalid = (message: string, fix: string, place?: string) =>
    problemAt("migration.invalid_code", message, fix, place);

  const named = changes.map((change) => ({ change, ...fieldsOf(migration, before, change) }));
  const all = named.flatMap(({ fields }) => fields);
  const isRepeated = (one: NewField, at: number) =>
    all.slice(0, at).some(({ collection, field }) => isSame(collection, one.collection) && isSame(field, one.field));
  const found = all.filter((one, at) => !isRepeated(one, at));
  const fields = found.map((one) => recorded(one, confirm, known));
  const problems = [
    ...(changes.length === 0
      ? [invalid("The code works out no field.", "export what `changeRecords` gives, or a list of these.")]
      : []),
    ...named.flatMap(({ change, wrong }) =>
      wrong.map(({ message, fix }) => invalid(message, fix, safeText(change.collection))),
    ),
    ...all
      .filter(isRepeated)
      .map((one) => invalid(`The code works out ${nameOf(one)} twice.`, "name each field in `to` once.", placeOf(one))),
    ...found.flatMap((one, at) =>
      wrongWith(migration, one, fields[at]?.confirmed === true).map(({ code, message, fix }) => ({
        ...problemAt(code, message, fix, placeOf(one)),
        ...(code === "migration.confirm_loss" && { change: yesFor(one) }),
      })),
    ),
  ];
  if (problems.length === 0 && known !== undefined && !worksOutTheSame(known.fields, fields)) {
    const message = "The corrected code works out other fields than before. A database can have those already.";
    problems.push(
      invalid(message, "leave the collections and `to` as they were, and plan another migration for the rest."),
    );
  }
  if (problems.length > 0) {
    return { ok: false, problems };
  }
  const withName = (one: Ref & { readonly name: string }) => ({ ...refOf(one), name: one.name });
  const workedOut = found.map(({ collection, field, from }) => ({
    collection: withName(collection),
    field: withName(field),
    from: from.map(withName),
  }));
  return { ok: true, code: { hash: hashOfCode(text), fields }, workedOut };
}

/** Whether a finished file says of its code what fits this migration. Somebody else may have written it. */
export function isRecordedRight(migration: Migration, before: Migration | undefined): boolean {
  const { code } = migration;
  if (code === undefined) {
    return true;
  }
  const [old, now] = [before === undefined ? [] : storedCollections(before), migration.model.collections];
  const nameIn = (all: readonly Collection[], collection: Ref, field: Ref) =>
    all.find((one) => isSame(one, collection))?.fields.find((one) => isSame(one, field))?.name ?? "";
  const changes = code.fields.map(({ collection, field, from }) => ({
    collection: now.find((one) => isSame(one, collection))?.name ?? "",
    from: from.map((one) => nameIn(old, collection, one)),
    to: [nameIn(now, collection, field)],
  }));
  const again = recordCode(migration, before, { file: "", text: "", changes }, { known: code });
  return again.ok && isDeepStrictEqual(again.code.fields, code.fields);
}

type Wrong = Pick<MigrationProblem, "message" | "fix">;

/** The fields by their names. What is not there is named, and left out. */
function fieldsOf(
  migration: Migration,
  before: Migration | undefined,
  { collection: name, from, to }: NamedChange,
): { readonly fields: readonly NewField[]; readonly wrong: readonly Wrong[] } {
  const was = (before === undefined ? [] : storedCollections(before)).find((one) => one.name === name);
  const collection = migration.model.collections.find((one) => one.name === name);
  const shown = safeText(name);
  if (was === undefined || collection === undefined || !isSame(was, collection)) {
    const message = `There is no collection ${shown} both before and after this migration.`;
    return { fields: [], wrong: [{ message, fix: "name a collection that can have records already." }] };
  }
  const wrong: Wrong[] = [];
  const isNew = (field: Ref) =>
    migration.changes.some(
      (change) => change.change === "add" && change.part === undefined && isFor(change, collection, field),
    );
  const sources = from.flatMap((one) => was.fields.find((field) => field.name === one) ?? []);
  const targets = to.flatMap((one) => collection.fields.find((field) => field.name === one && isNew(field)) ?? []);
  const unknown = from.filter((one) => !sources.some((field) => field.name === one));
  if (unknown.length > 0 || from.length === 0) {
    const message =
      from.length === 0 ? "`from` names no field." : `Before this migration, ${shown} had no ${listed(unknown)}.`;
    wrong.push({ message, fix: "name in `from` the fields that the records have already." });
  }
  const notNew = to.filter((one) => !targets.some((field) => field.name === one));
  if (notNew.length > 0 || to.length === 0) {
    const message = to.length === 0 ? "`to` names no field." : `This migration adds no ${listed(notNew)} to ${shown}.`;
    wrong.push({ message, fix: "name in `to` the fields that are new in this migration." });
  }
  const personal = sources.filter(
    (source) => isPersonal(source) || collection.fields.some((field) => isSame(field, source) && isPersonal(field)),
  );
  return { fields: targets.map((field) => ({ collection, field, from: sources, personal })), wrong };
}
const listed = (names: readonly string[]) => listOf(names.map(safeText));

const nameOf = ({ collection, field }: NewField) => `${safeText(field.name)} of ${safeText(collection.name)}`;
const placeOf = ({ collection, field }: NewField) => `${safeText(collection.name)}: fields: ${safeText(field.name)}`;

function wrongWith(
  { changes }: Migration,
  one: NewField,
  isConfirmed: boolean,
): readonly (Wrong & { readonly code: MigrationCode })[] {
  const { collection, field } = one;
  const personal = personalIn(one);
  const why = whyNot(one);
  const hasFill = changes.some((change) => change.fill !== undefined && isFor(change, collection, field));
  return [
    ...(why === undefined
      ? []
      : [
          {
            code: "migration.unsupported_change" as const,
            message: `Code cannot work out ${nameOf(one)}. ${why}`,
            fix: "take it out of `to`, and fill it with an action of the app.",
          },
        ]),
    ...(hasFill
      ? [
          {
            code: "migration.invalid_fill" as const,
            message: `${nameOf(one)} has a fill value, and code that works it out.`,
            fix: "take one of them out.",
          },
        ]
      : []),
    ...(personal.length === 0 || isConfirmed
      ? []
      : [
          {
            code: "migration.confirm_loss" as const,
            message:
              `${nameOf(one)} does not count as personal, and gets something from ${listed(personal)}. ` +
              "When the data of a person has to be erased, it is not found.",
            fix: "say yes to it, or make the new field personal.",
          },
        ]),
  ];
}

function whyNot({ collection, field }: NewField): string | undefined {
  if (collection.mode === "append-only") {
    return "The records of this collection are never edited.";
  }
  if (!possible.has(field.type)) {
    return `Its type is ${field.type}.`;
  }
  return "unique" in field && field.unique ? "It is unique, and two records could get the same value." : undefined;
}

/** What counts as personal, if the new field does not. */
const personalIn = ({ field, personal }: NewField): readonly string[] =>
  isPersonal(field) ? [] : personal.map(({ name }) => name);

/** A yes holds for the fields that are read now. If a correction reads another one, somebody has to say it again. */
function recorded(one: NewField, confirm: readonly ChangeRef[], known: RecordedCode | undefined): CodeField {
  const { collection, field, from, personal } = one;
  const old = known?.fields.find((other) => isFor(other, collection, field));
  const isCovered =
    old?.confirmed === true && personal.every((source) => old.from.some((other) => isSame(other, source)));
  const isAgreed = confirm.some(
    (ref) => ref.change === "add" && ref.part === undefined && isFor(ref, collection, field),
  );
  return {
    collection: refOf(collection),
    field: refOf(field),
    from: from.map(refOf),
    ...(personalIn(one).length > 0 && (isAgreed || isCovered) && { confirmed: true }),
  };
}

const worksOutTheSame = (known: readonly CodeField[], fields: readonly CodeField[]) =>
  known.length === fields.length &&
  known.every(({ collection, field }) => fields.some((one) => isFor(one, collection, field)));
