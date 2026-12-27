// Whether whoever hands out a role holds it themselves (RFC 38 rules 18 to 21).
import {
  type CheckedCondition,
  type Part as FieldPart,
  loadedPart,
  type Plain,
  plainOf,
} from "@unpublished/conditions";
import { ownerRole, type Ref } from "@unpublished/contracts";
import type { Everywhere } from "./everywhere.ts";
import { hasTurnedReadable } from "./expand.ts";
import type { ReadGrant } from "./read-rules.ts";
import type { Wholly } from "./uses.ts";

/** A grant that somebody lacks. It says nothing of its condition. */
export interface MissingGrant {
  readonly right: string;
  /** Only those that are missing: all of them, unless a grant of the giver lacks nothing else. Absent where the right has none. */
  readonly fields?: readonly Ref[];
  /** Whoever gives the role reads such records only as they are now, and it opens what they were before. */
  readonly history?: true;
}

/**
 * What somebody with the roles `giver` lacks to hold this role. An empty list: they hold it. `undefined`: the app has no
 * such role, so nobody holds it, also not whoever has it from before (rule 15). An owner may give a role without holding it,
 * and this says what they lack all the same: whoever asks looks first whether the giver is an owner.
 */
export type MissingFor = (giver: readonly string[], role: string) => readonly MissingGrant[] | undefined;

interface Held {
  readonly roles: ReadonlyMap<string, readonly ReadGrant[]>;
  readonly shown: (collection: Ref) => Plain;
  readonly everywhere: Everywhere;
  /** The right to read the records of this collection. */
  readonly readingOf: (collection: Ref) => string;
  readonly wholly: Wholly;
}
interface UsedField {
  readonly collection: Ref;
  readonly field: FieldPart;
  /** Of the record that the grant is about, and not of a related one, which can be of the same collection. */
  readonly isOwn: boolean;
}
type Reads = (used: UsedField) => boolean;
interface Lacking {
  readonly fields: readonly string[];
  /** Whether it lacks what the records were before. */
  readonly past: boolean;
}

export function missingIn({ roles, shown, everywhere, readingOf, wholly }: Held): MissingFor {
  const keyOf = (condition: CheckedCondition) => JSON.stringify(plainOf({ kind: "access", condition }, shown));

  /** Whether everything that fits `narrow` fits `wide` too, as far as their parts show it (rule 20). */
  function isWider(wide: CheckedCondition, narrow: CheckedCondition, about: Ref | undefined, reads: Reads): boolean {
    const [needed, given] = [partsOf(wide).map(keyOf), partsOf(narrow)];
    if (needed.length > 0 && hasTurnedReadable(narrow)) {
      return false;
    }
    const keys = given.map(keyOf);
    // Who sees which record would tell the giver what stands in a field that they may not read.
    const added = given.filter((_, index) => !needed.includes(keys[index] ?? ""));
    return needed.every((key) => keys.includes(key)) && added.every((part) => fieldsIn(part, about).every(reads));
  }

  /** What `own` lacks for `wanted`. `undefined`: it is about something else, or has a condition of its own. */
  function lackingIn(own: ReadGrant, wanted: ReadGrant, reads: Reads): Lacking | undefined {
    const isAsWide =
      own.right === wanted.right &&
      isWider(own.before.condition, wanted.before.condition, wanted.collection, reads) &&
      // Without a `check`, `after` is the condition before.
      (own.after === undefined ||
        wanted.after === undefined ||
        isWider(own.after.condition, wanted.after.condition, wanted.collection, reads));
    // Without the past, somebody could give away one that they may not read themselves.
    const past = wanted.opensPast && !own.opensPast;
    return isAsWide ? { fields: [...wanted.fields].filter((field) => !own.fields.has(field)), past } : undefined;
  }

  return (giver, role) => {
    // With the role itself among them, each of its grants is held by comparison, but for one with a turned `isReadable()`.
    // Nobody else holds what an owner has, also not with the same rights (rule 18).
    const isOnlyForOwners = role === ownerRole && !giver.includes(role);
    const own = isOnlyForOwners ? [] : giver.flatMap((name) => roles.get(name) ?? []);
    const who = [{ kind: "service", roles: giver }] as const;
    /** On every record. Each grant for reading covers the system fields. */
    const readsAll = ({ collection, field }: UsedField) => {
      const part = loadedPart(field);
      return wholly(who, readingOf(collection), "system" in part ? undefined : part);
    };
    return roles.get(role)?.flatMap((wanted) => {
      const isReading = wanted.collection !== undefined && wanted.right === readingOf(wanted.collection);
      // `everywhere` is about the records that the giver can read. That is enough only for a grant that shows no others.
      // It does not depend on who the member is.
      const reads: Reads = (used) =>
        readsAll(used) || (isReading && used.isOwn && everywhere(who, used.collection, used.field));
      const lacking = own.flatMap((one) => {
        return lackingIn(one, wanted, reads) ?? [];
      });
      const sizeOf = ({ fields, past }: Lacking) => fields.length + (past ? 1 : 0);
      const [least = { fields: [...wanted.fields], past: false }] = lacking.toSorted(
        (one, other) => sizeOf(one) - sizeOf(other),
      );
      if (lacking.length > 0 && sizeOf(least) === 0) {
        return [];
      }
      const { fields, past } = least;
      return [
        {
          right: wanted.right,
          ...(fields.length === 0 ? {} : { fields: fields.map(refOf) }),
          ...(past && { history: true as const }),
        },
      ];
    });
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

/** Every field that it asks for, of this record and of related ones. Without a record, there is no condition. */
function fieldsIn(condition: CheckedCondition, collection: Ref | undefined, isOwn = true): readonly UsedField[] {
  if (collection === undefined) {
    return [];
  }
  if ("and" in condition || "or" in condition) {
    return ("and" in condition ? condition.and : condition.or).flatMap((one) => fieldsIn(one, collection, isOwn));
  }
  if ("not" in condition) {
    return fieldsIn(condition.not, collection, isOwn);
  }
  if ("relation" in condition) {
    const { relation } = condition;
    const inner = "some" in condition ? condition.some : "every" in condition ? condition.every : condition.none;
    const link = "to" in relation ? { collection, field: relation.to, isOwn } : { ...relation.from, isOwn: false };
    return [link, ...fieldsIn(inner, condition.collection, false)];
  }
  return [{ collection, field: condition.field, isOwn }];
}

/** No ID of a field has a dot. */
function refOf(key: string): Ref {
  const dot = key.lastIndexOf(".");
  return { owner: key.slice(0, dot), id: key.slice(dot + 1) };
}
