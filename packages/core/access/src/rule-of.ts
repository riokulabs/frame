// The one rule that a right gives to whoever asks (RFC 22 rules 27 to 30).
import { type Params, type Plain, plainOf } from "@unpublished/conditions";
import type { Ref } from "@unpublished/contracts";
import { paramsOf } from "@unpublished/schema";
import { knownParams } from "./read-function.ts";
import type { ReadGrant } from "./read-rules.ts";

interface Person {
  readonly member: string;
  readonly roles: readonly string[];
}
export type Principal =
  | ({ readonly kind: "member" } & Person)
  | {
      readonly kind: "agent";
      /** The first agent, up to the one that asks. */
      readonly chain: readonly { readonly roles: readonly string[] }[];
      readonly actsFor: Person;
    }
  | { readonly kind: "service" | "system"; readonly roles: readonly string[] };

export interface Part {
  /** For `create`, the condition on the new record. */
  readonly before: Plain;
  /** Only for a change. */
  readonly after?: Plain;
  /** The owner and the ID of each, with a dot. */
  readonly fields: ReadonlySet<string>;
}
export interface Must {
  readonly must: Plain;
  readonly message: string;
}
export interface Side {
  readonly parts: readonly Part[];
}
export interface Rule {
  /** Nothing fits, whatever the record is. */
  readonly never: boolean;
  /** One for each principal. Each has to say yes. */
  readonly sides: readonly Side[];
  readonly must: readonly Must[];
  /** All of it before a change as one condition, for a query. */
  readonly where: Plain;
  readonly params: Params;
}
export type RuleOf = (principals: readonly Principal[], right: string) => Rule;

type Roles = ReadonlyMap<string, readonly ReadGrant[]>;

export function rulesOf(roles: Roles, shown: (collection: Ref) => Plain): RuleOf {
  // Once for all requests. A copy, because freezing would reach what the caller gave.
  const plainIn = (condition: ReadGrant["before"]) =>
    frozen(JSON.parse(JSON.stringify(plainOf(condition, shown))) as Plain);
  const plain = new Map(
    [...roles].map(([name, grants]) => [
      name,
      grants.map(({ right, before, after, fields }) => ({
        right,
        part: { before: plainIn(before), ...(after === undefined ? {} : { after: plainIn(after) }), fields },
      })),
    ]),
  );
  return (principals, right) => {
    const members: Record<string, string> = {};
    const sides = principals.map((principal, index): Side => {
      const { roles: names, member } = askerOf(principal);
      // Each has a name of its own for its member, so that nobody passes with the ID of another one (rule 28).
      const name = index === 0 ? "member" : `member${index + 1}`;
      if (member !== undefined) {
        members[name] = member;
      }
      const grants = names.flatMap((role) => plain.get(role) ?? []);
      return {
        parts: joined(grants.filter((grant) => grant.right === right).map(({ part }) => part)).map(naming(name)),
      };
    });
    const never = sides.length === 0 || sides.some(({ parts }) => parts.length === 0);
    const known = Object.fromEntries(Object.keys(members).map((name) => [name, knownParams.member]));
    return frozen({
      never,
      sides,
      must: [],
      where: never ? { or: [] } : { and: sides.map(({ parts }) => ({ or: parts.map(({ before }) => before) })) },
      params: paramsOf(known, "access", members).params,
    });
  };
}

/** Whoever is no member, service or system role has no roles here. An agent has none until its chain is looked at. */
function askerOf(principal: Principal): { readonly roles: readonly string[]; readonly member?: string } {
  switch (principal?.kind) {
    case "member":
      return { roles: principal.roles, member: principal.member };
    case "service":
    case "system":
      return { roles: principal.roles };
    default:
      return { roles: [] };
  }
}

/** Those with the same conditions as one (rule 29). Never others: the fields of one would go with the condition of another. */
function joined(parts: readonly Part[]): Part[] {
  const all = new Map<string, Part>();
  for (const part of parts) {
    const key = JSON.stringify([part.before, part.after]);
    const same = all.get(key);
    all.set(key, { ...part, fields: new Set([...(same?.fields ?? []), ...part.fields]) });
  }
  return [...all.values()];
}

const naming =
  (name: string) =>
  ({ before, after, fields }: Part): Part => ({
    before: renamed(before, name),
    ...(after === undefined ? {} : { after: renamed(after, name) }),
    fields,
  });

/** The condition with this name for its one param. */
function renamed(plain: Plain, name: string): Plain {
  if (name === "member") {
    return plain;
  }
  if ("and" in plain) {
    return { and: plain.and.map((one) => renamed(one, name)) };
  }
  if ("or" in plain) {
    return { or: plain.or.map((one) => renamed(one, name)) };
  }
  if ("some" in plain) {
    return { ...plain, some: renamed(plain.some, name) };
  }
  if ("none" in plain) {
    return { ...plain, none: renamed(plain.none, name) };
  }
  if ("isMissing" in plain) {
    return { isMissing: name };
  }
  return typeof plain.value === "object" && "param" in plain.value ? { ...plain, value: { param: name } } : plain;
}

const refuse = () => {
  throw new TypeError("A rule never changes.");
};
const unchanging = { add: { value: refuse }, delete: { value: refuse }, clear: { value: refuse } };

/** Also what stands inside. Freezing alone does not keep a set from getting more. */
function frozen<T>(value: T): T {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) {
    return value;
  }
  if (value instanceof Set) {
    Object.defineProperties(value, unchanging);
  }
  for (const key of Reflect.ownKeys(value)) {
    frozen(Reflect.get(value, key));
  }
  return Object.freeze(value);
}
