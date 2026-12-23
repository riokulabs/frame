// Puts the condition of an attribute where a rule asks for it (RFC 22 rules 5, 13 and 33).
import type { CheckedCondition } from "@unpublished/conditions";
import type { Ref } from "@unpublished/contracts";

/** Stands for the records of a collection for which the condition holds. */
export interface ReadAttribute {
  /** Absent if there is no such collection. That was reported where it is written. */
  readonly from: Ref | undefined;
  /** Absent if it has a mistake. That was reported too. */
  readonly condition: CheckedCondition | undefined;
}
export type Attributes = ReadonlyMap<string, ReadAttribute>;

interface Around {
  readonly attributes: Attributes;
  /** Gets the place of each attribute that stands where it cannot. */
  readonly refuse: (place: string, name: string) => void;
}

const nothing: CheckedCondition = { or: [] };

/**
 * In a checked condition an attribute is still a param with its name. So the limits count it as one comparison. The
 * places are those of the written condition, because a checked one has the same parts.
 */
export function expand(condition: CheckedCondition, collection: Ref, place: string, around: Around): CheckedCondition {
  const at = (key: string) => (place === "" ? key : `${place}.${key}`);
  const inside = (one: CheckedCondition, key: string, of = collection) => expand(one, of, at(key), around);
  if ("and" in condition) {
    return { and: condition.and.map((one, index) => inside(one, `and[${index}]`)) };
  }
  if ("or" in condition) {
    return { or: condition.or.map((one, index) => inside(one, `or[${index}]`)) };
  }
  if ("not" in condition) {
    return { not: inside(condition.not, "not") };
  }
  if ("some" in condition) {
    return { ...condition, some: inside(condition.some, "some", condition.collection) };
  }
  if ("every" in condition) {
    return { ...condition, every: inside(condition.every, "every", condition.collection) };
  }
  if ("none" in condition) {
    return { ...condition, none: inside(condition.none, "none", condition.collection) };
  }
  const { field, value } = condition;
  const name = typeof value === "object" && "param" in value ? value.param : undefined;
  const attribute = name === undefined ? undefined : around.attributes.get(name);
  if (name === undefined || attribute === undefined) {
    return condition;
  }
  const { from, condition: inner = nothing } = attribute;
  if (from === undefined) {
    return nothing;
  }
  // The record itself, or the one to which the field leads.
  if ("system" in field) {
    return field.system === "id" && isSame(collection, from) ? inner : refused(around, at("value"), name);
  }
  return condition.collection !== undefined && isSame(condition.collection, from)
    ? { relation: { to: field }, collection: from, some: inner }
    : refused(around, at("value"), name);
}

function refused({ refuse }: Around, place: string, name: string): CheckedCondition {
  refuse(place, name);
  return nothing;
}

const isSame = (one: Ref, other: Ref) => one.owner === other.owner && one.id === other.id;
