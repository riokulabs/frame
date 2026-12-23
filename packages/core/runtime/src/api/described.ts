// What an edge hears about the actions and collections of an app (RFC 37 rule 27).
import { recordFields } from "@unpublished/actions";
import type { Actions, CatalogField, Described, DescribedCollection, DescribedField } from "@unpublished/contracts";
import { sortPart } from "@unpublished/data";
import {
  type Collection,
  collectionIn,
  comparedIn,
  frozen,
  type Model,
  nameIn,
  operatorsOf,
  relationsOf,
} from "@unpublished/schema";

/**
 * Everybody may get it who may read the description. So it names no role, and the edge cannot change it.
 * The collections of the core are not in it: they have no address yet (rule 5).
 */
export function describedOf(
  model: Model,
  { catalog }: Pick<Actions, "catalog">,
): Pick<Described, "actions" | "collections"> {
  return frozen({
    actions: catalog.map(({ runsAs: _, ...action }) => structuredClone(action)).sort(byName),
    collections: model.collections.map((collection) => collectionOf(model, collection)).sort(byName),
  });
}

/** So the order in which the files were read changes nothing. */
const byName = (a: { readonly name: string }, b: { readonly name: string }) => (a.name < b.name ? -1 : 1);

function collectionOf(model: Model, collection: Collection): DescribedCollection {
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
  const relations = relationsOf(model, collection)
    .sort(byName)
    .map(({ name: relation, collection: target, isSingle }) => [
      relation,
      { collection: collectionIn(model, target).name, single: isSingle },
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
