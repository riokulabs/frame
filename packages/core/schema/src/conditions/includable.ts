// Every relation that an answer can bring along. Conditions and orders know only those that lead to one record.
import type { Field, Model, Ref } from "../model.ts";
import { type AnyCollection, collectionIn, nameIn, type Relation, relationsOf } from "./operators.ts";

type SeveralLinks = Extract<Field, { readonly type: "relation"; readonly many: true }>;
export const pointsToSeveral = (field: Field): field is SeveralLinks => field.type === "relation" && "many" in field;

/** A field with several links, and the collection that has it. */
export interface LinkField {
  readonly holder: Ref;
  readonly field: Ref;
}
export type Includable = Relation & { readonly links?: LinkField };

const refOf = ({ owner, id }: Ref): Ref => ({ owner, id });

/** In both directions. `links` is there for a relation through a field with several links. */
export function includableIn(model: Model, collection: AnyCollection): readonly Includable[] {
  const own = collection.fields.filter(pointsToSeveral).map((field): Includable => {
    const links = { holder: refOf(collection), field: refOf(field) };
    const name = nameIn(collection, field);
    return { name, part: { to: links.field }, collection: field.target, isSingle: false, links };
  });
  const others = collection.pointedAtBy.flatMap((from): Includable[] => {
    const holder = collectionIn(model, from.collection);
    const field = holder.fields.find(({ owner, id }) => owner === from.field.owner && id === from.field.id);
    if (field === undefined || !pointsToSeveral(field)) {
      return [];
    }
    const name = `${holder.name}.${nameIn(holder, field)}`;
    const links = { holder: from.collection, field: from.field };
    return [{ name, part: { from }, collection: from.collection, isSingle: false, links }];
  });
  return [...relationsOf(model, collection), ...own, ...others];
}
