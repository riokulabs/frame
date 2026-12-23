// Puts the condition of an attribute, or the rule of a related record, where a rule asks for it (RFC 22 rules 5, 13,
// 14 and 33).
import type { CheckedCondition } from "@unpublished/conditions";
import type { Ref } from "@unpublished/contracts";
import type { Size } from "./limits.ts";

/** Stands for the records of a collection for which the condition holds. */
export interface ReadAttribute {
  /** Absent if there is no such collection. That was reported where it is written. */
  readonly from: Ref | undefined;
  /** Absent if it has a mistake. That was reported too. */
  readonly condition: CheckedCondition | undefined;
  readonly size: Size;
}
export type Attributes = ReadonlyMap<string, ReadAttribute>;

interface Around {
  readonly attributes: Attributes;
  /** Gets the place of each attribute that stands where it cannot. */
  readonly refuse: (place: string, name: string) => void;
  /** The same for an `isReadable()` that no relation leads to. */
  readonly refuseReadable: (place: string) => void;
}
type Comparison = Extract<CheckedCondition, { form: unknown }>;
/** Gives what stands in place of a comparison. `collection` is that of the record which it is about. */
type Change = (comparison: Comparison, collection: Ref, place: string) => CheckedCondition;

const nothing: CheckedCondition = { or: [] };

/**
 * `record.ticket.isReadable()` in a checked condition: the ticket is in the list that this param stands for. So it
 * counts as one comparison. No attribute can have this name.
 */
export const readableParam = "isReadable()";
export const isReadableParam = (value: Comparison["value"]): boolean =>
  typeof value === "object" && "param" in value && value.param === readableParam;

/** The places are those of the written condition, because a checked one has the same parts. */
function changed(condition: CheckedCondition, collection: Ref, place: string, change: Change): CheckedCondition {
  const inside = (one: CheckedCondition, key: string, of = collection) =>
    changed(one, of, place === "" ? key : `${place}.${key}`, change);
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
  return change(condition, collection, place);
}

/** In a checked condition an attribute is still a param with its name. So the limits count it as one comparison. */
export function expand(
  condition: CheckedCondition,
  collection: Ref,
  { attributes, refuse, refuseReadable }: Around,
): CheckedCondition {
  return changed(condition, collection, "", (comparison, of, place) => {
    const { field, value } = comparison;
    if (isReadableParam(value)) {
      if (comparison.collection === undefined) {
        refuseReadable(place);
      }
      return comparison;
    }
    const name = typeof value === "object" && "param" in value ? value.param : undefined;
    const attribute = name === undefined ? undefined : attributes.get(name);
    if (name === undefined || attribute === undefined) {
      return comparison;
    }
    const refused = () => {
      refuse(place === "" ? "value" : `${place}.value`, name);
      return nothing;
    };
    const { from, condition: inner = nothing } = attribute;
    if (from === undefined) {
      return nothing;
    }
    // The record itself, or the one to which the field leads.
    if ("system" in field) {
      return field.system === "id" && isSame(of, from) ? inner : refused();
    }
    return "id" in field && comparison.collection !== undefined && isSame(comparison.collection, from)
      ? { relation: { to: field }, collection: from, some: inner }
      : refused();
  });
}

/**
 * Whether an `isReadable()` has an odd number of `not` and `none` around it (RFC 38 rule 20). Then the condition opens more
 * to somebody who may read less. In an expanded condition, that of an attribute counts too.
 */
export function hasTurnedReadable(condition: CheckedCondition, isTurned = false): boolean {
  const inside = (one: CheckedCondition) => hasTurnedReadable(one, isTurned);
  if ("and" in condition) {
    return condition.and.some(inside);
  }
  if ("or" in condition) {
    return condition.or.some(inside);
  }
  if ("not" in condition) {
    return hasTurnedReadable(condition.not, !isTurned);
  }
  if ("some" in condition) {
    return inside(condition.some);
  }
  if ("every" in condition) {
    return inside(condition.every);
  }
  if ("none" in condition) {
    return hasTurnedReadable(condition.none, !isTurned);
  }
  return isTurned && isReadableParam(condition.value);
}

/** Each `isReadable()` as the rule that `ruleOf` gives for its collection, down to the last one. */
export function writtenOut(
  condition: CheckedCondition,
  ruleOf: (collection: Ref) => CheckedCondition,
): CheckedCondition {
  const start = { owner: "", id: "" }; // Nothing here asks which record it is about.
  return changed(condition, start, "", (comparison) => {
    const { field, value, collection } = comparison;
    return isReadableParam(value) && collection !== undefined && "id" in field
      ? { relation: { to: field }, collection, some: writtenOut(ruleOf(collection), ruleOf) }
      : comparison;
  });
}

const isSame = (one: Ref, other: Ref) => one.owner === other.owner && one.id === other.id;
