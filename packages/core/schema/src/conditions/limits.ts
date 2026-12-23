// How large a condition may be, and which form it has (RFC 21 rules 1, 8 and 10).
import type { Kind } from "@unpublished/conditions";
import type { Fault } from "@unpublished/contracts";

export interface ConditionFault extends Fault {
  /** For one about a limit: the highest number allowed, and the one found. */
  readonly limit?: { readonly most: number; readonly found: number };
}

/** For the values of a param too. */
export const longestList: Readonly<Record<Kind, number>> = { access: 500, filter: 1000 };

const limits = {
  comparisons: [100, "comparisons"],
  objects: [200, "conditions in all"],
  levels: [8, "levels"],
  relations: [10, "relations"],
  nested: [2, "relations, one inside the other"],
  values: [10_000, "values in all lists"],
} as const;
type Limited = keyof typeof limits;
const mostLevels = limits.levels[0];

export type Entries = ReadonlyMap<string, unknown>;
const quantifiers = ["some", "every", "none"] as const;
export type Quantifier = (typeof quantifiers)[number];

/** Which form of rule 1 an object has. Nothing for any other value, and for one with a key too much or too few. */
export type Shape =
  | { readonly form: "and" | "or" | "not"; readonly inside: unknown }
  | { readonly form: "comparison"; readonly given: Entries }
  | { readonly form: Quantifier; readonly relation: unknown; readonly inside: unknown };

export function shapeOf(input: unknown): Shape | undefined {
  const given = entriesOf(input);
  if (given === undefined) {
    return undefined;
  }
  const word = (["and", "or", "not"] as const).find((key) => hasOnly(given, [key]));
  if (word !== undefined) {
    return { form: word, inside: given.get(word) };
  }
  if (hasOnly(given, given.get("op") === "isEmpty" ? ["field", "op"] : ["field", "op", "value"])) {
    return { form: "comparison", given };
  }
  const quantifier = quantifiers.find((key) => hasOnly(given, ["relation", key]));
  return quantifier && { form: quantifier, relation: given.get("relation"), inside: given.get(quantifier) };
}

const hasOnly = (given: Entries, keys: readonly string[]) =>
  given.size === keys.length && keys.every((key) => given.has(key));

/** One fault for each limit that is passed, at the first place that is too much. It looks no deeper than the levels allow. */
export function limitFaults(input: unknown, kind: Kind): ConditionFault[] {
  const found: Record<Limited, number> = { comparisons: 0, objects: 0, levels: 0, relations: 0, nested: 0, values: 0 };
  const places = new Map<Limited, string>();
  const lists: ConditionFault[] = [];

  function raise(what: Limited, to: number, place: string): void {
    found[what] = Math.max(found[what], to);
    if (to > limits[what][0] && !places.has(what)) {
      places.set(what, place);
    }
  }
  function countList(value: unknown, place: string): void {
    if (!Array.isArray(value)) {
      return;
    }
    if (value.length > longestList[kind]) {
      lists.push(faultAt(place, longestList[kind], "values in a list", value.length));
    }
    raise("values", found.values + value.length, place);
  }
  function count(one: unknown, place: string, level: number, nested: number): void {
    raise("objects", found.objects + 1, place);
    raise("levels", level, place);
    const shape = level > mostLevels ? undefined : shapeOf(one);
    if (shape === undefined) {
      return;
    }
    if (shape.form === "comparison") {
      raise("comparisons", found.comparisons + 1, place);
      if (shape.given.get("op") === "in") {
        countList(shape.given.get("value"), placeIn(place, "value"));
      }
      return;
    }
    const there = placeIn(place, shape.form);
    if (shape.form === "and" || shape.form === "or") {
      for (const [at, item] of (itemsOf(shape.inside) ?? []).entries()) {
        count(item, `${there}[${at}]`, level + 1, nested);
      }
      return;
    }
    const isRelation = shape.form !== "not";
    if (isRelation) {
      raise("relations", found.relations + 1, place);
      raise("nested", nested + 1, place);
    }
    count(shape.inside, there, level + 1, isRelation ? nested + 1 : nested);
  }

  count(input, "", 1, 0);
  return [
    ...[...places].map(([what, place]) => faultAt(place, limits[what][0], limits[what][1], found[what])),
    ...lists,
  ];
}

const faultAt = (place: string, most: number, words: string, found: number): ConditionFault => ({
  ...(place === "" ? {} : { field: place }),
  message: `Expected: at most ${most} ${words}.`,
  limit: { most, found },
});

export const placeIn = (place: string, key: string): string => (place === "" ? key : `${place}.${key}`);

/** Nothing for anything but a plain object without getters. An entry that is undefined counts as absent. */
export function entriesOf(value: unknown): Entries | undefined {
  if (typeof value !== "object" || value === null || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    return undefined;
  }
  const own = Object.entries(Object.getOwnPropertyDescriptors(value)).filter(([, { enumerable }]) => enumerable);
  return own.every(([, property]) => "value" in property)
    ? new Map(own.map(([key, property]) => [key, property.value] as const).filter(([, entry]) => entry !== undefined))
    : undefined;
}

/** The entries of a list. Nothing for one with a gap or a getter. It ends there, however long the list says that it is. */
export function itemsOf(value: unknown): unknown[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const items: unknown[] = [];
  for (let at = 0; at < value.length; at += 1) {
    const property = Object.getOwnPropertyDescriptor(value, at);
    if (property === undefined || !("value" in property)) {
      return undefined;
    }
    items.push(property.value);
  }
  return items;
}
