// The relations of a collection, in both directions, as a condition and an `include` name them.
import type { Way } from "@unpublished/conditions";
import type { Ref } from "@unpublished/contracts";
import type { Field, FieldRef, Model } from "../model.ts";
import { shownValue } from "../shown.ts";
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
  /** From the other side: the collection and its field. Only there if the name is a shorter one. */
  readonly longName?: string;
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

/**
 * The records that point here have the plural of their collection, or the name that the relation gives them. What a plugin
 * points to and does not own keeps the long name, so that no new plugin takes a name that the app uses already. So does a member.
 */
export function wayBackTo(
  target: Pick<AnyCollection, "owner">,
  { from, holder, field }: { readonly from: FieldRef; readonly holder: AnyCollection; readonly field: Field },
): Pick<Relation, "name" | "longName" | "part" | "collection"> {
  const longName = `${holder.name}.${nameIn(holder, field)}`;
  const part = { from: { collection: from.collection, field: from.field } };
  return keepsLongName(field.owner, target.owner)
    ? { name: longName, part, collection: from.collection }
    : { name: from.inverse ?? holder.plural, longName, part, collection: from.collection };
}
/** `owner` has the relation, and `target` the collection that it leads to. */
export const keepsLongName = (owner: string, target: string): boolean =>
  target === "core" || (owner !== "app" && owner !== target);

/** What to say to whoever wrote the long name of a relation that has a short one. */
export function shortNameFor(relations: readonly Relation[], given: unknown): string | undefined {
  const name = relations.find(({ longName }) => longName !== undefined && longName === given)?.name;
  return name === undefined
    ? undefined
    : `Expected: ${shownValue(name)}, which is the name of this relation from here.`;
}

function relationFrom(model: Model, collection: AnyCollection, from: FieldRef): Relation | undefined {
  const holder = collectionIn(model, from.collection);
  const field = holder.fields.find(({ owner, id }) => owner === from.field.owner && id === from.field.id);
  if (field === undefined) {
    return undefined;
  }
  const links = pointsToSeveral(field) && { links: { holder: from.collection, field: from.field } };
  return { ...wayBackTo(collection, { from, holder, field }), isSingle: false, ...links };
}

/** Its own relation fields, then those of others that lead here. */
export function relationsOf(model: Model, collection: AnyCollection): Relation[] {
  return [
    ...collection.fields.flatMap((field) => (field.type === "relation" ? [ownRelation(collection, field)] : [])),
    ...collection.pointedAtBy.flatMap((from) => relationFrom(model, collection, from) ?? []),
  ];
}
