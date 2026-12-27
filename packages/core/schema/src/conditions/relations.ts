// The relations of a collection, in both directions, as a condition and an `include` name them.
import type { Way } from "@unpublished/conditions";
import type { FieldRef, Ref } from "@unpublished/contracts";
import type { Field, Model } from "../model.ts";
import { type AnyCollection, collectionIn, nameIn } from "./operators.ts";

type SeveralLinks = Extract<Field, { readonly type: "relation"; readonly many: true }>;
export const pointsToSeveral = (field: Field): field is SeveralLinks => field.type === "relation" && "many" in field;

/** A field with several links, and the collection that has it. */
export interface LinkField {
  readonly holder: Ref;
  readonly field: Ref;
}
export interface Relation {
  /** As a condition from outside writes it. */
  readonly name: string;
  readonly part: Way;
  readonly collection: Ref;
  /** It leads to one record at most. */
  readonly isSingle: boolean;
  /** Only for a relation through a field with several links. */
  readonly links?: LinkField;
}

const refOf = ({ owner, id }: Ref): Ref => ({ owner, id });

function ownRelation(collection: AnyCollection, field: Extract<Field, { type: "relation" }>): Relation {
  const part = { to: refOf(field) };
  const links = pointsToSeveral(field) && { links: { holder: refOf(collection), field: refOf(field) } };
  return { name: nameIn(collection, field), part, collection: field.target, isSingle: !links, ...links };
}

function relationFrom(model: Model, from: FieldRef): Relation | undefined {
  const holder = collectionIn(model, from.collection);
  const field = holder.fields.find(({ owner, id }) => owner === from.field.owner && id === from.field.id);
  if (field === undefined) {
    return undefined;
  }
  const links = pointsToSeveral(field) && { links: { holder: from.collection, field: from.field } };
  const name = `${holder.name}.${nameIn(holder, field)}`;
  return { name, part: { from }, collection: from.collection, isSingle: false, ...links };
}

/** Its own relation fields, then those of others that lead here. */
export function relationsOf(model: Model, collection: AnyCollection): Relation[] {
  return [
    ...collection.fields.flatMap((field) => (field.type === "relation" ? [ownRelation(collection, field)] : [])),
    ...collection.pointedAtBy.flatMap((from) => relationFrom(model, from) ?? []),
  ];
}
