// How an app writes roles, restrictions and attributes (RFC 22 rules 1 to 8). Nothing here checks anything or throws:
// `makeAccess` reports every mistake of all of them at once. So each keeps what it was given as it is, in `written`.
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
}
export interface Grant {
  readonly right: string;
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
const watchers = new Set<AccessRule[]>();
/**
 * Notes each rule that is made from now on, until the function that it gives is called. So whoever loads the files of an
 * app finds one that no file exports: a restriction that is lost without a word leaves open what it should protect.
 */
export function watchRules(): () => readonly AccessRule[] {
  const made: AccessRule[] = [];
  watchers.add(made);
  return () => {
    watchers.delete(made);
    return made;
  };
}
function noted<T extends AccessRule>(rule: T): T {
  for (const made of watchers) {
    made.push(rule);
  }
  return rule;
}

export const defineRole = (name: string, written: RoleRule): Role => noted({ kind: "role", name, written });

export const defineRestriction = (right: string, written: RestrictionRule): Restriction =>
  noted({ kind: "restriction", right, written });

export const defineAttribute = (name: string, written: AttributeRule): Attribute =>
  noted({ kind: "attribute", name, written });

export const allow = (right: string, ...rule: [written?: GrantRule]): Grant =>
  rule.length === 0 ? { right } : ({ right, written: rule[0] } as Grant);

export const except = (...fields: readonly string[]): Except => ({ except: fields });
