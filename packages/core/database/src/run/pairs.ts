// One table before a migration and after it, and what stands there in between (RFC 19 rules 4 to 7 and 13).
import { isDeepStrictEqual } from "node:util";
import type { Collection, Ref } from "@unpublished/schema";
import { type Stored, storedCollections } from "../plan/plan.ts";
import type { Column, Key, Table } from "../tables/tables.ts";
import { isColumnHidden, isSame } from "./stored-tables.ts";

/** One table before and after. `during` has what the old and the new release both can write to (rules 6 and 7). */
export interface Pair {
  readonly collection: Ref;
  readonly old?: Table;
  readonly next?: Table;
  readonly during: readonly Column[];
  readonly passing: readonly Key[]; // indexes that only stand until contracting
  /** The columns from before that had no foreign key, because a plugin was disabled. */
  readonly wasHidden: ReadonlySet<string>;
  /** Whether it holds the folded forms of another one, and nothing that a person wrote (RFC 28). */
  readonly isFolded: boolean;
  /** Only of a table with links: their field. */
  readonly links?: Ref;
}
/** A new relation needs an index for its foreign key, and its unique one comes only while contracting. */
export function notYetUnique(before: Stored): (collection: Collection) => Collection {
  const all = storedCollections(before);
  return (collection) => {
    const old = all.find((one) => isSame(one, collection));
    const isNew = (field: Ref) => old !== undefined && !isIn(old.fields, field);
    const fields = collection.fields.map((field) =>
      field.type === "relation" && "unique" in field && isNew(field) ? { ...field, unique: false } : field,
    );
    return { ...collection, fields };
  };
}

const isIn = (list: readonly Ref[], one: Ref) => list.some((other) => isSame(other, one));

export function pairsOf(
  [old, middle, next]: readonly [readonly Table[], readonly Table[], readonly Table[]],
  before: Stored,
): Pair[] {
  const all = [...next, ...old.filter(({ name }) => !next.some((one) => one.name === name))];
  return all.map(({ name, collection }) => {
    const from = old.find((one) => one.name === name);
    const to = next.find((one) => one.name === name);
    const hidden = from?.columns.filter((column) => isColumnHidden(before, from, column)) ?? [];
    const links = (from ?? to)?.links;
    const wasHidden = links === undefined || hidden.length === 0 ? hidden : (from?.columns ?? []);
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
      wasHidden: new Set(wasHidden.map((column) => column.name)),
      isFolded: (from ?? to)?.folds !== undefined,
      ...(links && { links }),
    };
  });
}

function passingIn(old: Table | undefined, middle: Table | undefined, next: Table | undefined): Key[] {
  const others = new Set([...(old?.keys ?? []), ...(next?.keys ?? [])].map(({ name }) => name));
  return (middle?.keys ?? []).filter(({ name }) => !others.has(name));
}

/** Whether `to` of a change is an index of this field alone, as the one that a relation has. */
export function isIndexOf({ owner, id }: Ref, to: unknown): boolean {
  const part = { field: { owner, id } };
  const index = (to as { readonly value?: unknown } | null | undefined)?.value;
  return isDeepStrictEqual(index, [part]) || isDeepStrictEqual(index, [part, { system: "id" }]);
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
