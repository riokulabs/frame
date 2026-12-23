// What a question can name in a collection: its fields, and those that have an order (RFC 27 rules 5, 7 and 8).
import type { Part } from "@unpublished/conditions";
import type { Ref } from "@unpublished/contracts";
import { type AnyCollection, collectionIn, comparedIn, type Model, nameIn, relationsOf } from "@unpublished/schema";

export interface SortPart {
  /** As it was asked for, without the sign. */
  readonly name: string;
  readonly field: Part;
  readonly type: ReturnType<typeof comparedIn>[number]["type"];
  readonly descending: boolean;
  /** For a field of a related record. */
  readonly over?: { readonly relation: Ref; readonly collection: Ref };
}

const withoutOrder: ReadonlyMap<string, string> = new Map([
  ["text", "a text"],
  ["money", "an amount"],
  ["period", "a period"],
]);

export const refOf = ({ owner, id }: Ref): Ref => ({ owner, id });

/** Without `fee.currency`: only a condition, a group and a total name it (RFC 21 rule 36, RFC 27 rules 28 and 31). */
const fieldsIn = (collection: AnyCollection) => comparedIn(collection).filter(({ type }) => type !== "currency");

/** Every field with its name, also files and relations to several records, which no condition can name. */
export function partsIn(collection: AnyCollection): Map<unknown, Part> {
  const fields = "fields" in collection ? collection.fields : [];
  return new Map<unknown, Part>([
    ...fieldsIn(collection).map(({ name, part }) => [name, part] as const),
    ...fields.map((field) => [nameIn(collection, field), refOf(field)] as const),
  ]);
}

/** Nothing for a field that nobody can sort by (rule 8). One in the collection itself comes before one behind a relation. */
export function sortPart(model: Model, collection: AnyCollection, given: string): SortPart | undefined {
  const descending = given.startsWith("-");
  const name = descending ? given.slice(1) : given;
  const own = orderedIn(collection, name);
  if (own !== undefined) {
    return { name, ...own, descending };
  }
  for (const { name: relation, part, collection: target } of relationsOf(model, collection)) {
    if (!("to" in part && name.startsWith(`${relation}.`))) {
      continue;
    }
    const field = orderedIn(collectionIn(model, target), name.slice(relation.length + 1));
    if (field !== undefined) {
      return { name, ...field, descending, over: { relation: part.to, collection: target } };
    }
  }
  return undefined;
}

export const orderedNames = (collection: AnyCollection): string[] =>
  fieldsIn(collection).flatMap(({ name }) => (orderedIn(collection, name) === undefined ? [] : [name]));

/** What a field is that nobody can sort by. Nothing for one that is not there, or that has an order. */
export function withoutOrderIn(collection: AnyCollection, name: string): string | undefined {
  if (!partsIn(collection).has(name) || orderedIn(collection, name) !== undefined) {
    return undefined;
  }
  const found = fieldsIn(collection).find((one) => one.name === name);
  const isFile =
    "fields" in collection && collection.fields.some((one) => one.type === "file" && nameIn(collection, one) === name);
  return (found && withoutOrder.get(found.type)) ?? (isFile ? "a file" : "a relation");
}

function orderedIn(collection: AnyCollection, name: string): Pick<SortPart, "field" | "type"> | undefined {
  const found = fieldsIn(collection).find((one) => one.name === name);
  if (found === undefined || found.target !== undefined || withoutOrder.has(found.type)) {
    return undefined;
  }
  const { part, type } = found;
  return "system" in part && ["createdBy", "updatedBy"].includes(part.system) ? undefined : { field: part, type };
}
