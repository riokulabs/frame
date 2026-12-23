// Whether whoever hands out a role holds it themselves (RFC 38 rules 18 to 21).
import { type CheckedCondition, type Part as FieldPart, type Plain, plainOf } from "@unpublished/conditions";
import type { Ref } from "@unpublished/contracts";
import type { Everywhere } from "./everywhere.ts";
import { isReadableParam } from "./expand.ts";
import type { ReadGrant } from "./read-rules.ts";

/** A grant that somebody lacks. It says nothing of its condition. */
export interface MissingGrant {
  readonly right: string;
  /** Absent where the right is not about fields. */
  readonly fields?: readonly Ref[];
}

/**
 * What somebody with the roles `giver` lacks to hold this role. An empty list: they hold it. `undefined`: the app has no
 * such role, so nobody holds it, also not whoever has it from before (rule 15). An owner may give a role without holding it.
 */
export type MissingFor = (giver: readonly string[], role: string) => readonly MissingGrant[] | undefined;

interface Held {
  readonly roles: ReadonlyMap<string, readonly ReadGrant[]>;
  readonly shown: (collection: Ref) => Plain;
  readonly everywhere: Everywhere;
}
/** Of one collection. */
interface UsedField {
  readonly collection: Ref;
  readonly field: FieldPart;
}
type Reads = (used: UsedField) => boolean;

/** RFC 38 rule 9. */
const ofOwner = ["core.member.read", "core.role.give", "core.role.take", "core.role.list"];

export function missingIn({ roles, shown, everywhere }: Held): MissingFor {
  const keyOf = (condition: CheckedCondition) => JSON.stringify(plainOf({ kind: "access", condition }, shown));

  /** Whether everything that fits `narrow` fits `wide` too, as far as their parts show it (rule 20). */
  function isWider(wide: CheckedCondition, narrow: CheckedCondition, about: Ref | undefined, reads: Reads): boolean {
    const [needed, given] = [partsOf(wide).map(keyOf), partsOf(narrow)];
    if (needed.length > 0 && hasTurned(narrow)) {
      return false;
    }
    const keys = given.map(keyOf);
    // Who sees which record would tell the giver what stands in a field that they may not read.
    const added = given.filter((_, index) => !needed.includes(keys[index] ?? ""));
    return needed.every((key) => keys.includes(key)) && added.every((part) => fieldsIn(part, about).every(reads));
  }

  const covers = (own: ReadGrant, wanted: ReadGrant, reads: Reads) =>
    own.right === wanted.right &&
    [...wanted.fields].every((field) => own.fields.has(field)) &&
    isWider(own.before.condition, wanted.before.condition, wanted.collection, reads) &&
    // Without a `check`, `after` is the condition before.
    (own.after === undefined ||
      wanted.after === undefined ||
      isWider(own.after.condition, wanted.after.condition, wanted.collection, reads));

  return (giver, role) => {
    if (role === "owner") {
      return giver.includes(role) ? [] : ofOwner.map((right) => ({ right }));
    }
    // With the role itself among them, each of its grants is held by comparison, but for one with a turned `isReadable()`.
    const own = giver.flatMap((name) => roles.get(name) ?? []);
    // What can be read everywhere does not depend on who the member is.
    const reads: Reads = ({ collection, field }) => everywhere([{ kind: "service", roles: giver }], collection, field);
    return roles
      .get(role)
      ?.filter((wanted) => !own.some((one) => covers(one, wanted, reads)))
      .map(({ right, fields }) => ({ right, ...(fields.size === 0 ? {} : { fields: [...fields].map(refOf) }) }));
  };
}

/** The parts that are joined with "and", also where a `not` of an "or" joins them. */
function partsOf(condition: CheckedCondition, isNot = false): readonly CheckedCondition[] {
  if ("not" in condition) {
    return partsOf(condition.not, !isNot);
  }
  const joined = isNot ? "or" in condition && condition.or : "and" in condition && condition.and;
  return joined ? joined.flatMap((one) => partsOf(one, isNot)) : [isNot ? { not: condition } : condition];
}

/** Whether an `isReadable()` opens more to somebody who can read less: an odd number of `not` and `none` is around it. */
function hasTurned(condition: CheckedCondition, isOdd = false): boolean {
  if ("and" in condition || "or" in condition) {
    return ("and" in condition ? condition.and : condition.or).some((one) => hasTurned(one, isOdd));
  }
  if ("not" in condition) {
    return hasTurned(condition.not, !isOdd);
  }
  if ("relation" in condition) {
    return "none" in condition
      ? hasTurned(condition.none, !isOdd)
      : hasTurned("some" in condition ? condition.some : condition.every, isOdd);
  }
  return isOdd && isReadableParam(condition.value);
}

/** Every field that it asks for, of this record and of related ones. Without a record, there is no condition. */
function fieldsIn(condition: CheckedCondition, collection: Ref | undefined): readonly UsedField[] {
  if (collection === undefined) {
    return [];
  }
  if ("and" in condition || "or" in condition) {
    return ("and" in condition ? condition.and : condition.or).flatMap((one) => fieldsIn(one, collection));
  }
  if ("not" in condition) {
    return fieldsIn(condition.not, collection);
  }
  if ("relation" in condition) {
    const { relation } = condition;
    const inner = "some" in condition ? condition.some : "every" in condition ? condition.every : condition.none;
    const link = "to" in relation ? { collection, field: relation.to } : relation.from;
    return [link, ...fieldsIn(inner, condition.collection)];
  }
  return [{ collection, field: condition.field }];
}

/** No ID of a field has a dot. */
function refOf(key: string): Ref {
  const dot = key.lastIndexOf(".");
  return { owner: key.slice(0, dot), id: key.slice(dot + 1) };
}
