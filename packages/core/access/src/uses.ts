// What deleting and restoring ask of the rules (RFC 25 rules 13, 22 and 30): which fields their conditions use, and who
// may do something with every record.
import { type CheckedCondition, loadedPart } from "@unpublished/conditions";
import type { FieldRef, Ref } from "@unpublished/contracts";
import { isAlways } from "./everywhere.ts";
import type { ReadCondition } from "./read-function.ts";
import type { Principal, RuleOf } from "./rule-of.ts";

/**
 * Whether a condition of any grant or restriction uses this field, also from another collection. "from the other side" asks
 * only for those that look from the target of a relation at the records that point to it.
 */
export type Uses = (field: FieldRef, side?: typeof otherSide) => boolean;
const otherSide = "from the other side";
/** Whether each of them has a grant without a condition that covers the field, and no restriction stands on the right. */
export type Wholly = (principals: readonly Principal[], right: string, field?: Ref) => boolean;

/** A condition, and the collection of the record which it is about. */
export interface AboutRecord {
  readonly collection: Ref;
  readonly condition: ReadCondition;
}

/** `all` holds each rule of the app. So what `isReadable()` brings is in it as a rule of its own. */
export function usesIn(all: readonly AboutRecord[]): Uses {
  const used = new Set(all.flatMap(({ collection, condition }) => fieldsOf(condition.condition, collection)));
  return ({ collection, field }, side) => used.has(`${keyOf(collection, field)}${side ?? ""}`);
}

const keyOf = (collection: Ref, field: Ref) => `${collection.owner}.${collection.id} ${field.owner}.${field.id}`;

function fieldsOf(condition: CheckedCondition, collection: Ref): string[] {
  if ("and" in condition || "or" in condition) {
    return ("and" in condition ? condition.and : condition.or).flatMap((one) => fieldsOf(one, collection));
  }
  if ("not" in condition) {
    return fieldsOf(condition.not, collection);
  }
  if ("relation" in condition) {
    const { relation, collection: related, ...parts } = condition;
    const link =
      "to" in relation ? keyOf(collection, relation.to) : keyOf(relation.from.collection, relation.from.field);
    return [
      link,
      ...("to" in relation ? [] : [`${link}${otherSide}`]),
      ...Object.values(parts).flatMap((one) => fieldsOf(one, related)),
    ];
  }
  const field = loadedPart(condition.field);
  return "system" in field ? [] : [keyOf(collection, field)];
}

export const whollyIn =
  (ruleOf: RuleOf): Wholly =>
  (principals, right, field) => {
    const { never, sides, must } = ruleOf(principals, right);
    const covers = (fields: ReadonlySet<string>) => field === undefined || fields.has(`${field.owner}.${field.id}`);
    return (
      !never &&
      must.length === 0 &&
      sides.every(({ parts }) =>
        parts.some(
          ({ before, after, fields }) => isAlways(before) && (after === undefined || isAlways(after)) && covers(fields),
        ),
      )
    );
  };
