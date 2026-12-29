// The names that something had before (RFC 18 rules 14 and 19). Tables and columns keep the first one.
import { type Collection, columnNames, type Field, type Model, type Ref } from "@unpublished/schema";
import type { StoredNames } from "../tables/tables.ts";
import type { Stored, UnsupportedChange } from "./compare.ts";
import { storedCollections } from "./hidden-fields.ts";

/** What this needs of a history: its finished migrations in their order. */
export interface Past {
  readonly finished: readonly { readonly migration: Stored }[];
}

export interface NameInUse extends Omit<UnsupportedChange, "code"> {
  readonly code: "migration.name_in_use";
}

/** Everything that ever had an ID, with all its names, the first one first. */
interface Known<T> {
  readonly ref: Ref;
  readonly names: string[];
  readonly first: T;
  isThere: boolean; // in the last migration
}
interface KnownCollection extends Known<Collection> {
  readonly fields: Map<string, Known<Field>>;
}

const refText = ({ owner, id }: Ref) => JSON.stringify([owner, id]);

function remember<T extends Collection | Field, K extends Known<T>>(known: Map<string, K>, one: T, make: () => K): K {
  const entry = known.get(refText(one)) ?? make();
  known.set(refText(one), entry);
  entry.isThere = true;
  if (!entry.names.includes(one.name)) {
    entry.names.push(one.name);
  }
  return entry;
}

function everythingIn({ finished }: Past): Map<string, KnownCollection> {
  const known = new Map<string, KnownCollection>();
  const start = <T extends Collection | Field>(one: T): Known<T> => ({
    ...{ ref: { owner: one.owner, id: one.id }, names: [], first: one, isThere: true },
  });
  for (const { migration } of finished) {
    for (const collection of known.values()) {
      collection.isThere = false;
    }
    for (const one of storedCollections(migration)) {
      const collection = remember(known, one, () => ({ ...start(one), fields: new Map() }));
      for (const field of collection.fields.values()) {
        field.isThere = false;
      }
      for (const field of one.fields) {
        remember(collection.fields, field, () => start(field));
      }
    }
  }
  return known;
}

export function storedNames(history: Past): StoredNames {
  const known = everythingIn(history);
  const firstTexts = firstTextsIn(history);
  const raises = raisesIn(history);
  /** After the first `count` migrations. */
  const namesAfter = (count: number): StoredNames =>
    Object.assign(
      (collection: Ref, field?: Ref) => {
        const found = known.get(refText(collection));
        return (field === undefined ? found : found?.fields.get(refText(field)))?.first.name;
      },
      {
        hadText: (collection: Ref) => (firstTexts.get(refText(collection)) ?? count) < count,
        widest: (collection: Ref, field: Ref) =>
          raises.get(refText(collection) + refText(field))?.findLast(({ at }) => at < count)?.max,
        // One that is not in the history is what stood there before the first one.
        after: (one: object) => namesAfter(history.finished.findIndex(({ migration }) => migration === one) + 1),
      },
    );
  return namesAfter(history.finished.length);
}

/** For each `string`, the places of the migrations that gave it a larger `max` than it ever had, in their order. */
function raisesIn({ finished }: Past): ReadonlyMap<string, readonly { readonly at: number; readonly max: number }[]> {
  const found = new Map<string, { readonly at: number; readonly max: number }[]>();
  for (const [at, { migration }] of finished.entries()) {
    for (const collection of storedCollections(migration)) {
      for (const field of collection.fields) {
        const place = refText(collection) + refText(field);
        const before = found.get(place) ?? [];
        if (field.type === "string" && field.max > (before.at(-1)?.max ?? 0)) {
          found.set(place, [...before, { at, max: field.max }]);
        }
      }
    }
  }
  return found;
}

/** For each collection, the place of the migration that brought its first `string`. */
function firstTextsIn({ finished }: Past): ReadonlyMap<string, number> {
  const found = new Map<string, number>();
  for (const [at, { migration }] of finished.entries()) {
    for (const one of storedCollections(migration).filter(({ fields }) =>
      fields.some(({ type }) => type === "string"),
    )) {
      found.set(refText(one), found.get(refText(one)) ?? at);
    }
  }
  return found;
}

/** Each name, ID or column of the model that something else had in an earlier migration. */
export function namesInUse(history: Past, model: Model): NameInUse[] {
  const known = everythingIn(history);
  return [...ofCollections(known, model), ...entriesInUse(history, model)];
}

const ofCollections = (known: ReadonlyMap<string, KnownCollection>, model: Model) =>
  model.collections.flatMap((collection): NameInUse[] => {
    const { name } = collection;
    const before = known.get(refText(collection));
    if (before?.isThere === false) {
      return [usedId(name, collection, "a collection")];
    }
    const other = otherWith(known, collection);
    return [
      ...(other === undefined ? [] : [usedName(name, name, `the collection ${other.ref.id}`)]),
      // A new collection has a table of its own.
      ...(before === undefined ? [] : collection.fields.flatMap((field) => ofField(name, before.fields, field))),
    ];
  });

/**
 * An entry of `takes` that has the ID of one that is gone, or of one in another collection. What records take is written
 * down with the ID alone, so contracting the older migration would remove what the new entry gave out.
 */
function entriesInUse({ finished }: Past, model: Model): NameInUse[] {
  const last = new Map<string, { readonly collection: Collection; readonly migration: Stored }>();
  for (const { migration } of finished) {
    for (const collection of storedCollections(migration)) {
      for (const { id } of collection.takes ?? []) {
        last.set(refText({ owner: collection.owner, id }), { collection, migration });
      }
    }
  }
  const newest = finished.at(-1)?.migration;
  return model.collections.flatMap((collection) =>
    (collection.takes ?? []).flatMap(({ id }) => {
      const before = last.get(refText({ owner: collection.owner, id }));
      const isSame = before && before.migration === newest && before.collection.id === collection.id;
      if (before === undefined || isSame) {
        return [];
      }
      const { name } = before.collection;
      const message = `The ID ${id} belongs to an entry of \`takes\` in ${name}, or did before.`;
      return [inUse(`${collection.name}: takes: ${id}`, message, "Give it a new ID.")];
    }),
  );
}

/** What has another ID and had this name. */
const otherWith = <K extends Known<unknown>>(known: ReadonlyMap<string, K>, one: Collection | Field): K | undefined =>
  [...known].find(([key, { names }]) => key !== refText(one) && names.includes(one.name))?.[1];

function ofField(collection: string, known: ReadonlyMap<string, Known<Field>>, field: Field): NameInUse[] {
  const place = `${collection}: fields: ${field.name}`;
  const before = known.get(refText(field));
  if (before?.isThere === false) {
    return [usedId(place, field, `a field of ${collection}`)];
  }
  const other = otherWith(known, field);
  if (other !== undefined) {
    return [usedName(place, field.name, `the field ${other.ref.id} of ${collection}`)];
  }
  return before === undefined ? usedColumn(place, collection, known, field) : [];
}

function usedColumn(
  place: string,
  collection: string,
  known: ReadonlyMap<string, Known<Field>>,
  field: Field,
): NameInUse[] {
  const columns = columnNames(field);
  return [...known.values()].flatMap(({ ref, first }) => {
    const column = columnNames(first).find((one) => columns.includes(one));
    const message =
      `The column ${column}, which the field ${field.name} of ${collection} needs, ` +
      `belongs to the field ${ref.id}, once called ${first.name}.`;
    return column === undefined ? [] : [inUse(place, message, otherName)];
  });
}

const otherName = "Choose another name.";
const inUse = (place: string, message: string, fix: string): NameInUse => ({
  ...{ code: "migration.name_in_use", message, where: [{ place }], fix },
});
const usedName = (place: string, name: string, whose: string) =>
  inUse(place, `The name ${name} belonged to ${whose} before.`, otherName);
const usedId = (place: string, { id }: Ref, what: string) =>
  inUse(
    place,
    `The ID ${id} belonged to ${what} that was removed before.`,
    "Give it a new ID, and a name that nothing had before.",
  );
