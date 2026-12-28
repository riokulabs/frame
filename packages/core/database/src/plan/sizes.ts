// What stands side by side until contracting (RFC 18 rule 22), and what disabled plugins left (RFC 49 rule 30).
import {
  type Collection,
  type Field,
  fieldsWeight,
  indexWeight,
  listOf,
  type Model,
  mostFields,
  mostInIndex,
  mostWeight,
  type Ref,
  roomFor,
} from "@unpublished/schema";
import {
  columnsLength,
  columnsWeight,
  maximumIndexes,
  maximumLength,
  maximumWeight,
  type StoredNames,
  tablesOf,
  withRoom,
} from "../tables/tables.ts";
import type { Stored, UnsupportedChange } from "./compare.ts";
import { isFromPlugin, storedCollections } from "./hidden-fields.ts";

export interface TooLarge extends Omit<UnsupportedChange, "code"> {
  readonly code: "migration.too_large";
}

const refText = ({ owner, id }: Ref) => JSON.stringify([owner, id]);
/** Without the widths from before: what is too large by today's `max` is so without them too. */
const onlyNames =
  (names: StoredNames): StoredNames =>
  (collection, field) =>
    names(collection, field);

/** What no table can have, on one of the two databases. Without this, a migration that can never run could be finished. */
export function tooLargeAlone(next: Model, names: StoredNames): TooLarge[] {
  const problems = (["postgres", "mariadb"] as const).flatMap((engine) => {
    const outcome = tablesOf(engine, next, onlyNames(names));
    return outcome.ok ? [] : outcome.problems.filter(({ code }) => code !== "database.unsupported_collection");
  });
  const once = new Map(problems.map((problem) => [problem.message, problem]));
  return [...once.values()].map((problem) => ({ ...problem, code: "migration.too_large" }));
}

/** What a collection is by itself, `tooLargeAlone` says. */
export const tooLargeTogether = (stored: Stored, next: Model, names: StoredNames): TooLarge[] =>
  tooLargeWith([stored], next, names);

/** The same with several models from before, because what each of them has can still be there (RFC 19 rule 28). */
export function tooLargeWith(stored: readonly Stored[], next: Model, names: StoredNames): TooLarge[] {
  return next.collections.flatMap((after) => {
    const before = stored.flatMap((one) => storedCollections(one).filter((old) => refText(old) === refText(after)));
    return before.length === 0
      ? []
      : [
          ...fieldsTogether(before, after, names),
          ...indexesTogether(before, after, next, names),
          ...tooHeavyIndexes(before, after, names),
        ];
  });
}

/** The fields that `after` does not have any more, as they were last. */
function goneFrom(before: readonly Collection[], after: Collection): Field[] {
  const next = new Set(after.fields.map(refText));
  const old = new Map(before.flatMap(({ fields }) => fields).map((field) => [refText(field), field]));
  return [...old].filter(([ref]) => !next.has(ref)).map(([, field]) => field);
}

/** Those whose columns have more room than their `max` needs today. */
const stayingWide = (fields: readonly Field[], asStored: readonly Field[]): Field[] =>
  fields.filter((field, index) => {
    const stored = asStored[index];
    return field.type === "string" && stored?.type === "string" && roomFor(stored.max) > roomFor(field.max);
  });

function fieldsTogether(before: readonly Collection[], after: Collection, names: StoredNames): TooLarge[] {
  const gone = goneFrom(before, after);
  const today = [...after.fields, ...gone];
  const all = withRoom({ ...after, fields: today }, names).fields;
  const [what, whatToday] = [tooMuchIn(all), tooMuchIn(today)];
  if (what === undefined || (whatToday !== undefined && gone.length === 0)) {
    return []; // `tooLargeAlone` says the second.
  }
  const also = gone.some((field) => isFromPlugin(field, after))
    ? " What a disabled plugin left counts too, and stays."
    : "";
  return whatToday === undefined
    ? [tooWide(after, "fields", stayingWide(today, all), what + also)]
    : [tooLarge(after, "fields", what + also)];
}

/** The first limit that these pass in one table. */
function tooMuchIn(fields: readonly Field[]): string | undefined {
  const weight = fieldsWeight(fields);
  if (fields.length > mostFields || weight > mostWeight) {
    const are = `Together these are ${fields.length} fields, which weigh ${weight}.`;
    return `${are} At most ${mostFields} are possible, and they can weigh at most ${mostWeight}.`;
  }
  const inTable = columnsWeight(fields);
  if (inTable > maximumWeight) {
    return `Together the columns weigh ${inTable}. At most ${maximumWeight} is possible.`;
  }
  const length = columnsLength(fields);
  return length > maximumLength
    ? `Together the columns are ${length} bytes long. At most ${maximumLength} are possible.`
    : undefined;
}

/** Also those that this plan removes: until contracting, they stand on the columns that it makes wider. */
function tooHeavyIndexes(before: readonly Collection[], after: Collection, names: StoredNames): TooLarge[] {
  const today = [...after.fields, ...goneFrom(before, after)];
  const all = withRoom({ ...after, fields: today }, names).fields;
  const byRef = new Map(all.map((field) => [refText(field), field]));
  const lasting = new Set(after.indexes.map((parts) => JSON.stringify(parts)));
  const indexes = new Map(
    [after, ...before].flatMap((one) => one.indexes).map((parts) => [JSON.stringify(parts), parts]),
  );
  return [...indexes].flatMap(([text, parts]) => {
    const fields = parts.map((part) => ("field" in part ? byRef.get(refText(part.field)) : undefined));
    const weight = indexWeight(fields);
    if (weight <= mostInIndex) {
      return [];
    }
    const over = listOf(fields.flatMap((field) => field?.name ?? []));
    const what = `The index over ${over} weighs ${weight} with them. It can weigh at most ${mostInIndex}.`;
    const own = fields.filter((field) => field !== undefined);
    const wide = stayingWide(today, all).filter((field) => own.some((one) => refText(one) === refText(field)));
    return lasting.has(text) && wide.length > 0
      ? [tooWide(after, "indexes", wide, what)]
      : [
          tooLarge(
            after,
            "indexes",
            `The index over ${over} would weigh ${weight} until then. It can weigh at most ${mostInIndex}.`,
          ),
        ];
  });
}

function indexesTogether(
  before: readonly Collection[],
  after: Collection,
  model: Model,
  names: StoredNames,
): TooLarge[] {
  const count = new Set([...before, after].flatMap((one) => indexNames(one, model, names))).size;
  return count > maximumIndexes
    ? [tooLarge(after, "indexes", `Together these are ${count} indexes. At most ${maximumIndexes} are possible.`)]
    : [];
}

/** By their names, which say the same as their columns. They are the same on both databases. */
function indexNames(collection: Collection, model: Model, names: StoredNames): string[] {
  const outcome = tablesOf("postgres", { ...model, collections: [collection] }, onlyNames(names));
  const keys = outcome.ok ? (outcome.tables[0]?.keys ?? []) : [];
  return keys.filter(({ kind }) => kind === "ix" || kind === "uq").map(({ name }) => name);
}

const tooLarge = ({ name }: Collection, part: "fields" | "indexes", what: string): TooLarge => ({
  code: "migration.too_large",
  message: `Until contracting, what this plan removes from ${name} stands beside what it adds. ${what}`,
  where: [{ place: `${name}: ${part}` }],
  fix: "Remove the old ones now and contract. Then add the new ones in a later migration.",
});

/** By today's `max` all would fit. */
const tooWide = ({ name }: Collection, part: "fields" | "indexes", wide: readonly Field[], what: string): TooLarge => ({
  code: "migration.too_large",
  message:
    `A column stays as wide as the largest "max" that its text ever had. In ${name}, that is so for ` +
    `${listOf(wide.map((field) => field.name))}, and a smaller "max" changes nothing for them. ${what}`,
  where: [{ place: `${name}: ${part}` }],
  fix:
    'Give the texts that this plan adds or makes wider a smaller "max" or the type "text", ' +
    "or move fields to a second collection.",
});
