// One table before a migration and after it, and what stands there in between (RFC 19 rules 4 to 7 and 13).
import type { Collection, Ref } from "@unpublished/schema";
import type { Stored } from "../plan/plan.ts";
import type { Column, Key, Table } from "../tables/tables.ts";

/** One table before and after. `during` has what the old and the new release both can write to (rules 6 and 7). */
export interface Pair {
  readonly collection: Ref;
  readonly old?: Table;
  readonly next?: Table;
  readonly during: readonly Column[];
  readonly passing: readonly Key[]; // indexes that only stand until contracting
  readonly isHidden: boolean;
  readonly wasHidden: boolean;
  /** Whether it holds the folded forms of another one, and nothing that a person wrote (RFC 28). */
  readonly isFolded: boolean;
}
/** A new relation needs an index for its foreign key, and its unique one comes only while contracting. */
export const notYetUnique = (collections: readonly Collection[], { model, hidden }: Stored): Collection[] =>
  collections.map((collection) => {
    const old = [...model.collections, ...hidden].find((one) => isSame(one, collection));
    const isNew = (field: Ref) => old !== undefined && !isIn(old.fields, field);
    const fields = collection.fields.map((field) =>
      field.type === "relation" && "unique" in field && isNew(field) ? { ...field, unique: false } : field,
    );
    return { ...collection, fields };
  });

export const isSame = (a: Ref | undefined, b: Ref | undefined) => a?.owner === b?.owner && a?.id === b?.id;
const isIn = (list: readonly Ref[], one: Ref) => list.some((other) => isSame(other, one));

export function pairsOf(
  [old, middle, next]: readonly [readonly Table[], readonly Table[], readonly Table[]],
  before: readonly Ref[],
  now: readonly Ref[],
): Pair[] {
  const all = [...next, ...old.filter(({ name }) => !next.some((one) => one.name === name))];
  return all.map(({ name, collection }) => {
    const stored = old.find((one) => one.name === name);
    const to = next.find((one) => one.name === name);
    const wasHidden = isIn(before, collection);
    const isFolded = (stored ?? to)?.folds !== undefined;
    // The foreign keys of a disabled plugin are gone already, but for the one from the folded forms to their record.
    const isGone = ({ kind }: Key) => wasHidden && !isFolded && kind === "fk";
    const from = stored && { ...stored, keys: stored.keys.filter((key) => !isGone(key)) };
    const left = from && to ? from.columns.filter((column) => !has(to, column)).map((one) => leftOver(from, one)) : [];
    return {
      collection,
      ...(from && { old: from }),
      ...(to && { next: to }),
      during: [...(to?.columns ?? []), ...left],
      passing: passingIn(
        from,
        middle.find((one) => one.name === name),
        to,
      ),
      isHidden: isIn(now, collection),
      wasHidden,
      isFolded,
    };
  });
}

function passingIn(old: Table | undefined, middle: Table | undefined, next: Table | undefined): Key[] {
  const others = new Set([...(old?.keys ?? []), ...(next?.keys ?? [])].map(({ name }) => name));
  return (middle?.keys ?? []).filter(({ name }) => !others.has(name));
}

export const has = ({ columns }: Table, { name }: Pick<Column, "name">) =>
  columns.some((column) => column.name === name);
const isUnique = ({ keys }: Table, { name }: Column) =>
  keys.some(({ kind, columns }) => kind === "uq" && columns.includes(name));

/** The new release does not know this column, and leaves it out. */
function leftOver(table: Table, column: Column): Column {
  const { default: value, ...rest } = column;
  return value === undefined || isUnique(table, column) ? { ...rest, required: false } : column;
}
