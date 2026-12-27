// What a refused question says would have been right. Names stand only in a text about the collection that is asked,
// and no text shows what was sent (RFC 21 rule 10, RFC 27 rule 1).
import { safeValue } from "@unpublished/contracts";
import { type AnyCollection, includableIn, listOf, type Model, relationsOf, shortNameFor } from "@unpublished/schema";
import { namesIn } from "./names.ts";

const longestName = 100;
const plainName = /^\w+$/;

/** A name comes from outside, so it can have any length. One with a dot or a space is written `["message.ticket"]`. */
export function placeOf(place: string, name: string): string {
  const cut = name.slice(0, longestName);
  if (!plainName.test(cut)) {
    return `${place}[${safeValue(cut)}]`;
  }
  return place === "" ? cut : `${place}.${cut}`;
}

/** `null` stands for nothing here, unlike in many other interfaces. */
export const orLeaveOut = (given: unknown, message: string): string =>
  given === null ? `${message} Without a value, leave the key out.` : message;

export const expectedKey = (allowed: readonly string[]): string =>
  `There is no such key here. Expected: one of these: ${listOf(allowed)}.`;

export const expectedField = (collection: AnyCollection, isRelated: boolean): string =>
  isRelated
    ? "Expected: a field of the related collection."
    : `Expected: one of these: ${listOf([...namesIn(collection).keys()])}.`;

/** The names of other collections that lead here are not told, unless `given` is the long name of one. */
export function expectedRelation(model: Model, collection: AnyCollection, given: string, isRelated: boolean): string {
  const short = shortNameFor(includableIn(model, collection), given);
  if (short !== undefined) {
    return short;
  }
  if (isRelated) {
    return "Expected: a relation of the related collection.";
  }
  const own = includableIn(model, collection).flatMap(({ name, part }) => ("to" in part ? [name] : []));
  const other = "has the plural of that collection as its name, or the one that the relation gives it.";
  return own.length === 0
    ? `Expected: a relation. This collection has none of its own, and one that leads here from another ${other}`
    : `Expected: one of these: ${listOf(own)}. One that leads here from another collection ${other}`;
}

const direction = 'With "-" in front for the opposite direction.';

export function expectedOrder(model: Model, collection: AnyCollection, given: unknown, isRelated: boolean): string {
  if (isRelated) {
    return `Expected: a field of the related collection that has an order. ${direction}`;
  }
  const name = typeof given === "string" ? given.replace(/^-/, "") : "";
  const over = ownRelations(model, collection).find((relation) => name.startsWith(`${relation}.`));
  if (over !== undefined) {
    return `Expected: after ${safeValue(`${over}.`)}, a field of the related collection that has an order.`;
  }
  const names = namesIn(collection);
  const ordered = [...names].flatMap(([one, { order }]) => (order === undefined ? [] : [one]));
  const fields = `Expected: one of these: ${listOf(ordered)}.`;
  const found = names.get(name);
  return found === undefined || found.order !== undefined
    ? `${fields} ${direction} A field of a related record is written as the relation, a dot and the field.`
    : `${safeValue(name)} is ${found.kind}, and has no order. ${fields}`;
}

const ownRelations = (model: Model, collection: AnyCollection) =>
  relationsOf(model, collection).flatMap(({ name, part }) => ("to" in part ? [name] : []));
