// The tables of everything that a migration left, also of what disabled plugins have there (RFC 19 rule 29, RFC 49 rules
// 27 and 29).
import type { Collection, Model, Ref } from "@unpublished/schema";
import type { Engine } from "../connect/connect.ts";
import { type Stored, storedCollections } from "../plan/plan.ts";
import { type Column, type Key, type StoredNames, type Table, type TablesOutcome, tablesOf } from "../tables/tables.ts";

export const isSame = (a: Ref | undefined, b: Ref | undefined) => a?.owner === b?.owner && a?.id === b?.id;

type At = Pick<Table, "collection">;
/** Whether a disabled plugin added it to the collection of somebody else. */
const isOfHiddenField = ({ hiddenFields = [] }: Stored, { collection }: At, { field: ref }: Column): boolean =>
  ref !== undefined && hiddenFields.some((one) => isSame(one.collection, collection) && isSame(one.field, ref));

/** Whether the column is there while nobody sees it: its plugin is disabled, or that of the whole collection. */
export const isColumnHidden = (stored: Stored, at: At, column: Column): boolean =>
  stored.hidden.some((one) => isSame(one, at.collection)) || isOfHiddenField(stored, at, column);

/** `core` is that of the model in use, and `change` what a collection is for this moment. `stored` is one of the migrations of `names`. */
export function storedTables(
  engine: Engine,
  stored: Stored,
  core: Model,
  names: StoredNames,
  change: (collection: Collection) => Collection = (one) => one,
): TablesOutcome {
  const made = tablesOf(
    engine,
    { ...core, collections: storedCollections(stored).map(change) },
    names.after?.(stored) ?? names,
  );
  return made.ok ? { ok: true, tables: made.tables.map((table) => whileHidden(table, stored)) } : made;
}

/**
 * Nobody writes a hidden column, so it has no foreign key. A hidden field has no default either: a record from this time
 * would have a value that nobody gave it. Folded forms go on belonging to their record. Links lose both keys: otherwise a
 * record that has some could not be deleted.
 */
function whileHidden(table: Table, stored: Stored): Table {
  const away = new Set(table.columns.filter((one) => isColumnHidden(stored, table, one)).map(({ name }) => name));
  const isLeft = ({ kind, columns: [, name = ""] }: Key) =>
    kind !== "fk" || (table.links === undefined ? !away.has(name) : away.size === 0);
  return {
    ...table,
    columns: table.columns.map((column) => {
      const { default: _, ...others } = column;
      return isOfHiddenField(stored, table, column) ? others : column;
    }),
    keys: table.folds === undefined ? table.keys.filter(isLeft) : table.keys,
  };
}
