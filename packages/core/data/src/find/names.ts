// What a question can name in a collection: its fields, and those that have an order (RFC 27 rules 5, 7 and 8).
import type { Part } from "@unpublished/conditions";
import type { Ref } from "@unpublished/contracts";
import { type AnyCollection, collectionIn, comparedIn, type Model, nameIn, relationsOf } from "@unpublished/schema";
import { pointsToSeveral } from "./several-links.ts";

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
export const keyOf = ({ owner, id }: Ref) => `${owner}.${id}`;

interface Named {
  readonly part: Part;
  /** Nothing for one that nobody can sort by (rule 8). */
  readonly order?: Pick<SortPart, "field" | "type">;
  /** Such as "a text". */
  readonly kind: string;
}

/** A collection never changes, and a question can name many fields of it. So its names are put together once. */
const known = new WeakMap<AnyCollection, ReadonlyMap<string, Named>>();

/** Every field with its name, also files and relations to several records, which no condition can name. */
export function namesIn(collection: AnyCollection): ReadonlyMap<string, Named> {
  const names = known.get(collection) ?? readNames(collection);
  known.set(collection, names);
  return names;
}

function readNames(collection: AnyCollection): ReadonlyMap<string, Named> {
  const names = new Map<string, Named>();
  for (const { name, part, type, target } of comparedIn(collection)) {
    const isPerson = "system" in part && ["createdBy", "updatedBy"].includes(part.system);
    const hasOrder = target === undefined && !withoutOrder.has(type) && !isPerson;
    // Only a condition, a group and a total name `fee.currency` (RFC 21 rule 36, RFC 27 rules 28 and 31).
    if (type !== "currency") {
      const kind = withoutOrder.get(type) ?? "a relation";
      names.set(name, { part, kind, ...(hasOrder ? { order: { field: part, type } } : {}) });
    }
  }
  for (const field of collection.fields) {
    const name = nameIn(collection, field);
    if (!names.has(name)) {
      names.set(name, { part: refOf(field), kind: field.type === "file" ? "a file" : "a relation" });
    }
  }
  return names;
}

/** Nothing for a field that nobody can sort by (rule 8). One in the collection itself comes before one behind a relation. */
export function sortPart(model: Model, collection: AnyCollection, given: string): SortPart | undefined {
  const descending = given.startsWith("-");
  const name = descending ? given.slice(1) : given;
  const own = namesIn(collection).get(name)?.order;
  if (own !== undefined) {
    return { name, ...own, descending };
  }
  for (const { name: relation, part, collection: target } of relationsOf(model, collection)) {
    if (!("to" in part && name.startsWith(`${relation}.`))) {
      continue;
    }
    const field = namesIn(collectionIn(model, target)).get(name.slice(relation.length + 1))?.order;
    if (field !== undefined) {
      return { name, ...field, descending, over: { relation: part.to, collection: target } };
    }
  }
  return undefined;
}

const alwaysThere = ["id", "version"];

/** The fields of an answer: those that were asked for, or all. Every record has its ID and its version anyway. */
export function fieldsOf(asked: {
  readonly collection: AnyCollection;
  readonly select?: readonly Part[];
  readonly links?: readonly Ref[];
}) {
  const { collection, select, links } = asked;
  const own = new Map(collection.fields.map((field) => [keyOf(field), field] as const));
  const isWanted = (part: Part) =>
    select === undefined || select.some((one) => JSON.stringify(one) === JSON.stringify(part));
  return [...namesIn(collection)].flatMap(([name, { part }]) => {
    if (alwaysThere.includes(name) || !isWanted(part)) {
      return [];
    }
    const field = "id" in part ? own.get(keyOf(part)) : undefined;
    if (field === undefined && !("system" in part)) {
      throw new TypeError(`Nobody knows what stands in the field ${name}.`);
    }
    const isLeftOut =
      field !== undefined && pointsToSeveral(field) && links?.every((one) => keyOf(one) !== keyOf(field));
    return isLeftOut === true ? [] : [{ name, part, field }];
  });
}
