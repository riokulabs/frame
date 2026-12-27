// What an edge hears about the actions and collections of an app (RFC 37 rule 27).
import { recordFields } from "@unpublished/actions";
import type { Actions, CatalogField, Described, DescribedCollection, DescribedField } from "@unpublished/contracts";
import { sortPart } from "@unpublished/data";
import {
  type Collection,
  type CoreCollection,
  collectionIn,
  comparedIn,
  coreMember,
  frozen,
  includableIn,
  type Model,
  nameIn,
  operatorsOf,
} from "@unpublished/schema";

/**
 * Everybody may get it who may read the description. So it names no role, and the edge cannot change it.
 * Of the core, only the members are in it, because nothing else of it has an address (rule 5).
 */
export function describedOf(
  model: Model,
  { catalog }: Pick<Actions, "catalog">,
): Pick<Described, "actions" | "collections"> {
  const members = model.core.filter(({ id }) => id === coreMember.id);
  return frozen({
    actions: catalog.map(({ runsAs: _, ...action }) => structuredClone(action)).sort(byName),
    collections: [...model.collections, ...members].map((collection) => collectionOf(model, collection)).sort(byName),
  });
}

/** So the order in which the files were read changes nothing. */
const byName = (a: { readonly name: string }, b: { readonly name: string }) => (a.name < b.name ? -1 : 1);

function collectionOf(model: Model, collection: Collection | CoreCollection): DescribedCollection {
  const { name, owner, plural, fields } = collection;
  const compares = new Map(comparedIn(collection).map((one) => [one.name, operatorsOf(one)]));
  // Without the mark, a field counts as personal, but a state does not (rule 21).
  const personal = new Map(fields.map((one) => [nameIn(collection, one), one.personal ?? one.type !== "state"]));
  const described = ([field, inCatalog]: [string, CatalogField]): [string, DescribedField] => [
    field,
    {
      ...inCatalog,
      personal: personal.get(field) ?? false,
      compares: [...(compares.get(field) ?? [])],
      sorts: sortPart(model, collection, field) !== undefined,
    },
  ];
  const relations = [...includableIn(model, collection)]
    .sort(byName)
    .map(({ name: relation, collection: target, isSingle, links }) => [
      relation,
      { collection: collectionIn(model, target).name, single: isSingle, ...(links && { several: true }) },
    ]);
  return {
    ...{ name, owner, plural },
    fields: Object.fromEntries(
      [...Object.entries(ofEveryRecord(name)), ...Object.entries(recordFields(model, collection))].map(described),
    ),
    relations: Object.fromEntries(relations),
  };
}

const always = { required: true, nullable: false, notEmpty: false };
/** Empty for a system role and a service (RFC 24 rule 32). */
const member: CatalogField = {
  ...{ type: "id", settings: { collection: "core.member" } },
  ...{ required: false, nullable: true, notEmpty: false },
};
const ofEveryRecord = (collection: string): Readonly<Record<string, CatalogField>> => ({
  id: { type: "id", settings: { collection }, ...always },
  version: { type: "integer", settings: {}, ...always },
  createdAt: { type: "datetime", settings: {}, ...always },
  createdBy: member,
  updatedAt: { type: "datetime", settings: {}, ...always },
  updatedBy: member,
});
