// The fields that plugins added to collections of others, while their plugin goes and comes back (RFC 49 rules 21 to 25
// and 30).
import type { Collection, Field, HiddenField, Model, Ref } from "@unpublished/schema";

/** What the last finished migration left. */
export interface Stored {
  readonly model: Pick<Model, "collections">;
  readonly hidden: readonly Collection[];
  readonly hiddenFields?: readonly HiddenField[];
}

/** Hidden fields that stand beside a new one. They stay, and nobody sees them. */
export interface LeftBehind {
  readonly collection: Ref;
  readonly plugin: string; // its key
  readonly fields: number;
}

const refText = ({ owner, id }: Ref) => JSON.stringify([owner, id]);
const compare = (a: string, b: string) => Number(a > b) - Number(a < b);

/** Whether a plugin added the field to the collection of somebody else. */
export const isFromPlugin = (field: Ref, collection: Ref): boolean =>
  field.owner !== "app" && field.owner !== collection.owner;

/** By the text of the reference of each collection. */
function byCollection(hiddenFields: readonly HiddenField[]): ReadonlyMap<string, readonly Field[]> {
  const groups = Map.groupBy(hiddenFields, ({ collection }) => refText(collection));
  return new Map([...groups].map(([ref, some]) => [ref, some.map(({ field }) => field)]));
}

/** Everything that has a column: the collections of the model and the hidden ones, each with its hidden fields too. */
export function storedCollections({ model, hidden, hiddenFields = [] }: Stored): Collection[] {
  const left = byCollection(hiddenFields);
  return [...model.collections, ...hidden].map((one) => {
    const fields = left.get(refText(one));
    return fields === undefined ? one : { ...one, fields: [...one.fields, ...fields] };
  });
}

/** One collection from before, and what happens to the fields in it that plugins added. */
export interface Before {
  /** As it was stored. */
  readonly stored: Collection;
  /** The same with the fields that come back: what the new one is compared with. */
  readonly collection: Collection;
  /** Those that plugins which are enabled again left there. */
  readonly shown: readonly Field[];
  /** Those of the plugins that are not enabled any more. */
  readonly hiding: readonly Field[];
  /** Those that were hidden before this. */
  readonly left: readonly Field[];
  /** Those that are hidden after it. */
  readonly hidden: readonly HiddenField[];
}

/** `isDisabled` says it of the owner of a field or a collection. */
export function fieldsBefore(before: Stored, isDisabled: (one: Ref) => boolean): Before[] {
  const all = byCollection(before.hiddenFields ?? []);
  return [...before.model.collections, ...before.hidden].map((stored) => {
    const left = all.get(refText(stored)) ?? [];
    const shown = left.filter((field) => !isDisabled(field));
    const isAdded = (field: Field) => isFromPlugin(field, stored);
    const hiding = stored.fields.filter((field) => isAdded(field) && isDisabled(field));
    const stays = stored.fields.filter((field) => !hiding.includes(field));
    // In the order of a model (rule 11), so that a field that comes back moves none of the others.
    const added = [...stays.filter(isAdded), ...shown].sort((a, b) => compare(a.name, b.name));
    const fields = [...stays.filter((field) => !isAdded(field)), ...added];
    return {
      ...{ stored, shown, hiding, left },
      collection: { ...stored, fields: shown.length === 0 ? stays : fields },
      hidden: [...left.filter(isDisabled), ...hiding].map((field) => ({
        collection: { owner: stored.owner, id: stored.id },
        field,
      })),
    };
  });
}

/** A hidden collection has only what its owner wrote (rule 23). */
export function withoutAdded(collection: Collection): Collection {
  const { fields, indexes } = collection;
  const isOwn = (one: Ref) => !isFromPlugin(one, collection);
  return {
    ...collection,
    fields: fields.filter(isOwn),
    indexes: indexes.filter((parts) => parts.every((part) => "system" in part || isOwn(part.field))),
  };
}

/** Rule 21. */
export const inOrder = (hiddenFields: readonly HiddenField[]): HiddenField[] =>
  hiddenFields.toSorted(
    (a, b) =>
      compare(a.collection.owner, b.collection.owner) ||
      compare(a.collection.id, b.collection.id) ||
      compare(a.field.owner, b.field.owner) ||
      compare(a.field.id, b.field.id),
  );

/** `collections` are those that get a new field from a plugin. */
export function leftBehindIn(collections: readonly Ref[], hiddenFields: readonly HiddenField[]): LeftBehind[] {
  const getting = new Set(collections.map(refText));
  const groups = Map.groupBy(
    hiddenFields.filter(({ collection }) => getting.has(refText(collection))),
    ({ collection, field }) => JSON.stringify([collection.owner, collection.id, field.owner]),
  );
  return [...groups.values()].flatMap((some) => {
    const [first] = some;
    return first === undefined
      ? []
      : [{ collection: first.collection, plugin: first.field.owner, fields: some.length }];
  });
}
