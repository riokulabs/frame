// What stands side by side until contracting (RFC 18 rule 22), and what disabled plugins left (RFC 49 rule 30).
import { type Collection, fieldsWeight, type Model, mostFields, mostWeight, type Ref } from "@unpublished/schema";
import { columnsWeight, maximumIndexes, maximumWeight, type StoredNames, tablesOf } from "../tables/tables.ts";
import type { Stored, UnsupportedChange } from "./compare.ts";
import { isFromPlugin, storedCollections } from "./hidden-fields.ts";

export interface TooLarge extends Omit<UnsupportedChange, "code"> {
  readonly code: "migration.too_large";
}

const refText = ({ owner, id }: Ref) => JSON.stringify([owner, id]);

/** What no table can have, on one of the two databases. Without this, a migration that can never run could be finished. */
export function tooLargeAlone(next: Model, names: StoredNames): TooLarge[] {
  const problems = (["postgres", "mariadb"] as const).flatMap((engine) => {
    const outcome = tablesOf(engine, next, names);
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
      : [...fieldsTogether(before, after), ...indexesTogether(before, after, next, names)];
  });
}

function fieldsTogether(before: readonly Collection[], after: Collection): TooLarge[] {
  const next = new Set(after.fields.map(refText));
  const old = new Map(before.flatMap(({ fields }) => fields).map((field) => [refText(field), field]));
  const gone = [...old].filter(([ref]) => !next.has(ref)).map(([, field]) => field);
  const all = [...after.fields, ...gone];
  if (gone.length === 0) {
    return [];
  }
  const [weight, inTable] = [fieldsWeight(all), columnsWeight(all)];
  const also = gone.some((field) => isFromPlugin(field, after))
    ? " What a disabled plugin left counts too, and stays."
    : "";
  if (all.length > mostFields || weight > mostWeight) {
    const are = `Together these are ${all.length} fields, which weigh ${weight}.`;
    const limit = `At most ${mostFields} are possible, and they can weigh at most ${mostWeight}.`;
    return [tooLarge(after, "fields", `${are} ${limit}${also}`)];
  }
  return inTable > maximumWeight
    ? [tooLarge(after, "fields", `Together the columns weigh ${inTable}. At most ${maximumWeight} is possible.${also}`)]
    : [];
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
  const outcome = tablesOf("postgres", { ...model, collections: [collection] }, names);
  const keys = outcome.ok ? (outcome.tables[0]?.keys ?? []) : [];
  return keys.filter(({ kind }) => kind === "ix" || kind === "uq").map(({ name }) => name);
}

const tooLarge = ({ name }: Collection, part: "fields" | "indexes", what: string): TooLarge => ({
  code: "migration.too_large",
  message: `Until contracting, what this plan removes from ${name} stands beside what it adds. ${what}`,
  where: [{ place: `${name}: ${part}` }],
  fix: "Remove the old ones now and contract. Then add the new ones in a later migration.",
});
