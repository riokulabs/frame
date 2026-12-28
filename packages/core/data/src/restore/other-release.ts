// Reads a record from the trash as this release knows its collection: fields can have come and gone since it was deleted.
import type { Json } from "@unpublished/contracts";
import { byCodeColumn, fromOther, isFromPlugin, storedCollections, type Table } from "@unpublished/database";
import { type Collection, columnNames, type Field, nameIn, pointsToSeveral } from "@unpublished/schema";
import { RaisedDataError } from "../error.ts";
import { valueFrom } from "../find/find.ts";
import { asSaved, type NextRecord, type StoredPast, tableIn } from "../save/save.ts";

type Filled = NextRecord["filled"][number];
interface Row {
  /** By the owner and the ID of each field, with a dot. */
  readonly values: Readonly<Record<string, Json>>;
  /** By the name of the column. */
  readonly columns: Readonly<Record<string, Json>> | null;
}
interface KnownField {
  readonly field: Field;
  /** Of a hidden one, the column is there and the model does not have it. Its plugin is not enabled. */
  readonly now: "in the model" | "hidden" | "removed";
  /** Nothing else ever had one of these names: a migration would have refused it. */
  readonly columns: readonly string[];
  /** What the records without a value got when the field became required. */
  readonly fill?: Json;
}
export interface KnownFields {
  readonly collection: Collection;
  readonly byKey: ReadonlyMap<string, KnownField>;
  readonly table: Table;
}
export interface ReadValues {
  /** A field that the record did not have when it was deleted is not in it. */
  readonly ofModel: ReadonlyMap<Field, Json>;
  readonly ofHidden: readonly Filled[];
  /** False if something in it is of a release that is newer than this one. */
  readonly isKnown: boolean;
}

const keyOf = ({ owner, id }: Pick<Field, "owner" | "id">) => `${owner}.${id}`;

interface Before {
  /** As it was last stored. */
  field: Field;
  /** The first name that it had. Its columns keep that. */
  readonly name: string;
  fill?: Json;
}

function everStored(finished: StoredPast["finished"], collection: Collection): ReadonlyMap<string, Before> {
  const isOwn = (one: Pick<Field, "owner" | "id">) => keyOf(one) === keyOf(collection);
  const before = new Map<string, Before>();
  for (const { migration } of finished) {
    for (const field of storedCollections(migration).find(isOwn)?.fields ?? []) {
      const known = before.get(keyOf(field));
      before.set(keyOf(field), { name: field.name, ...known, field });
    }
    for (const { change, collection: of, field, fill } of migration.changes) {
      const known = field && isOwn(of) ? before.get(keyOf(field)) : undefined;
      if (known !== undefined && change === "require" && fill !== undefined) {
        known.fill = fill;
      }
    }
  }
  return before;
}

/** Every field that the collection has or had, by what the migrations of this release say. */
export function knownFields(
  { tables, past }: { readonly tables: readonly Table[]; readonly past?: StoredPast | undefined },
  collection: Collection,
): KnownFields {
  const { finished = [] } = past ?? {};
  const table = tableIn(past?.tables ?? tables, collection);
  const columnsNow = (key: string) =>
    table.columns.filter(({ field }) => field !== undefined && keyOf(field) === key).map(({ name }) => name);
  const hidden = new Set(
    (finished.at(-1)?.migration.hiddenFields ?? [])
      .filter((one) => keyOf(one.collection) === keyOf(collection))
      .map(({ field }) => keyOf(field)),
  );
  const byKey = new Map<string, KnownField>();
  for (const [key, { field, name, fill }] of everStored(finished, collection)) {
    const isHidden = hidden.has(key);
    const columns = isHidden ? columnsNow(key) : columnNames({ ...field, name });
    byKey.set(key, { field, now: isHidden ? "hidden" : "removed", columns, ...(fill !== undefined && { fill }) });
  }
  for (const field of collection.fields) {
    const key = keyOf(field);
    byKey.set(key, { ...byKey.get(key), field, now: "in the model", columns: columnsNow(key) });
  }
  return { collection, byKey, table };
}

/** The values as they stood when the record was deleted. What a migration removed since then is left out. */
export function valuesIn({ byKey, table }: KnownFields, { values, columns }: Row): ReadValues {
  const ofModel = new Map<Field, Json>();
  const ofHidden: Filled[] = [];
  let isKnown = true;
  const put = (known: KnownField | undefined, value: Json) => {
    if (known === undefined) {
      isKnown = false;
    } else if (known.now === "in the model") {
      ofModel.set(known.field, value);
    } else if (known.now === "hidden") {
      ofHidden.push({ name: known.field.name, field: known.field, value, isGiven: false });
    }
  };
  // The name of a system field has no dot.
  for (const [key, value] of Object.entries(values).filter(([name]) => name.includes("."))) {
    put(byKey.get(key), value);
  }
  // That one is no value, and a migration that is over has taken the column away. Whoever writes the record back looks for it.
  const names = Object.keys(columns ?? {}).filter((column) => column !== byCodeColumn);
  const ofColumns = Map.groupBy(names, (column) =>
    [...byKey.values()].find((one) => one.columns.includes(column)),
  );
  for (const [known, names] of ofColumns) {
    const read = (column: string | undefined) => {
      const form = table.columns.find(({ name }) => name === column)?.form;
      const value = column !== undefined && names.includes(column) ? columns?.[column] : undefined;
      return form === undefined || value === undefined ? null : fromOther(form, value);
    };
    const [first, second] = known?.columns ?? [];
    put(known, known?.now === "removed" ? null : valueFrom(known?.field.type, read(first), read(second)));
  }
  return { ofModel, ofHidden, isKnown };
}

/** The values with which it comes back, and those of them that this gives it. */
export function completed({ collection, byKey }: KnownFields, { ofModel }: Pick<ReadValues, "ofModel">) {
  const given: { readonly field: Field; readonly value: Json }[] = [];
  const missing: string[] = [];
  const filled = collection.fields.map((field): Filled => {
    const name = nameIn(collection, field);
    const before = ofModel.get(field);
    if (pointsToSeveral(field)) {
      // A field that is new since then begins without links, as in every other record.
      return { name, field, value: before ?? [], isGiven: false };
    }
    const isNeeded = "required" in field && field.required;
    if (before !== undefined && (before !== null || !isNeeded)) {
      return { name, field, value: before, isGiven: false }; // Empty stays empty, whatever the default is.
    }
    const value = forNobody(
      field,
      byKey.get(keyOf(field))?.fill,
      before === undefined && !isFromPlugin(field, collection),
    );
    if (value !== null) {
      given.push({ field, value });
    } else if (isNeeded) {
      missing.push(name);
    }
    return { name, field, value, isGiven: false };
  });
  if (missing.length > 0) {
    const message = `A record of ${collection.name} was deleted without a value that it needs by now.`;
    throw new RaisedDataError("data.conflict", message, missing);
  }
  return { filled, given };
}

/**
 * What the other records without a value got: that of the migration, and for a new field otherwise its default. One that a plugin
 * added stays empty, as in every other record from before.
 */
function forNobody(field: Field, fill: Json | undefined, takesDefault: boolean): Json {
  const first = field.type === "state" ? field.initial.id : "default" in field ? field.default : undefined;
  const value = fill ?? (takesDefault ? first : undefined);
  return value === undefined || value === null ? null : (asSaved(field, value) as Json);
}
