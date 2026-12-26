// How an app writes roles, restrictions and attributes (RFC 22 rules 1 to 8). Nothing here checks anything or throws:
// `makeAccess` reports every mistake of all of them at once. So each keeps a copy of what it was given, in `written`.
import { noteDefinition } from "../noted.ts";
import type { RuleFunction } from "./where.ts";

/** All fields but these. */
export interface Except {
  readonly except: readonly string[];
}
export interface GrantRule {
  readonly where?: RuleFunction;
  /** For a change: what holds afterwards. */
  readonly check?: RuleFunction;
  readonly fields?: readonly string[] | Except;
  /**
   * Only for reading, beside `where`. With `true`, whoever may read a record by this grant may read its history too, also from
   * a time when the condition did not fit. A grant without a condition opens the history anyway.
   */
  readonly history?: boolean;
}
export interface Grant {
  /** With a list, the same rule for each right in it, about the records of its own collection. */
  readonly right: string | readonly string[];
  /** Absent only if nothing was given. Undefined is a mistake: it would be a grant for every record. */
  readonly written?: GrantRule;
}

export interface RoleRule {
  readonly grants: readonly Grant[];
}
export interface Role {
  readonly kind: "role";
  readonly name: string;
  readonly written: RoleRule;
}

export interface RestrictionRule {
  readonly must: RuleFunction;
  readonly message: string;
  /** Only for reading. Unless each restriction on a collection says `true`, nobody reads the history of its records. */
  readonly history?: boolean;
}
export interface Restriction {
  readonly kind: "restriction";
  readonly right: string;
  readonly written: RestrictionRule;
}

export interface AttributeRule {
  /** The collection whose records it stands for. */
  readonly from: string;
  readonly where: RuleFunction;
}
export interface Attribute {
  readonly kind: "attribute";
  readonly name: string;
  readonly written: AttributeRule;
}

export type AccessRule = Role | Restriction | Attribute;

/** From the list of grants down to the names under `except`. It ends for something that contains itself. */
const deepest = 6;

/**
 * A copy of the lists and plain objects in it as they are now. Otherwise a right that somebody adds to a shared list for a
 * later grant would also come to an earlier one, perhaps without its condition, and no check could see it. It runs no getter
 * and repairs nothing: whatever is wrong is in the copy too, and is refused when the app is checked.
 */
function copyOf<T>(value: T, depth = 0): T {
  if (typeof value !== "object" || value === null || depth > deepest) {
    return value;
  }
  try {
    return copyOfObject(value, depth);
  } catch {
    return value; // Such as a proxy that is gone. The check says what is wrong with it.
  }
}

function copyOfObject<T extends object>(value: T, depth: number): T {
  const prototype = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) {
    return value;
  }
  const copy = Array.isArray(value) ? [] : Object.create(prototype);
  for (const key of Reflect.ownKeys(value)) {
    const entry = Object.getOwnPropertyDescriptor(value, key);
    if (entry !== undefined) {
      Object.defineProperty(copy, key, "value" in entry ? { ...entry, value: copyOf(entry.value, depth + 1) } : entry);
    }
  }
  return copy;
}

export const defineRole = (name: string, written: RoleRule): Role =>
  noteDefinition("role", name, { kind: "role", name, written: copyOf(written) });

export const defineRestriction = (right: string, written: RestrictionRule): Restriction =>
  noteDefinition("restriction", right, { kind: "restriction", right, written: copyOf(written) });

export const defineAttribute = (name: string, written: AttributeRule): Attribute =>
  noteDefinition("attribute", name, { kind: "attribute", name, written: copyOf(written) });

/** One right, or a list of them that all get the same rule. */
export const allow = (right: string | readonly string[], ...rule: [written?: GrantRule]): Grant =>
  rule.length === 0 ? { right: copyOf(right) } : ({ right: copyOf(right), written: copyOf(rule[0]) } as Grant);

export const except = (...fields: readonly string[]): Except => ({ except: fields });
