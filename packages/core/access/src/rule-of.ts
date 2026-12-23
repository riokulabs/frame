// The one rule that a right gives to whoever asks (RFC 22 rules 27 to 30).
import { type Params, type Plain, plainOf } from "@unpublished/conditions";
import type { Ref } from "@unpublished/contracts";
import { paramsOf } from "@unpublished/schema";
import { knownParams } from "./read-function.ts";
import type { ReadRestriction } from "./read-restriction.ts";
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
interface Written {
  readonly roles: Roles;
  /** Those of the plugins. Only a system role can be one of them. */
  readonly pluginRoles: Roles;
  readonly restrictions: readonly ReadRestriction[];
  readonly shown: (collection: Ref) => Plain;
}

export function rulesOf({ roles, pluginRoles, restrictions, shown }: Written): RuleOf {
  // Once for all requests. A copy, because freezing would reach what the caller gave.
  const plainIn = (condition: ReadGrant["before"]) =>
    frozen(JSON.parse(JSON.stringify(plainOf(condition, shown))) as Plain);
  const partsIn = (all: Roles) =>
    new Map(
      [...all].map(([name, grants]) => [
        name,
        grants.map(({ right, before, after, fields }) => ({
          right,
          part: { before: plainIn(before), ...(after === undefined ? {} : { after: plainIn(after) }), fields },
        })),
      ]),
    );
  const granted = partsIn(roles);
  const grantedToPlugins = partsIn(pluginRoles);
  const restricted = restrictions.map(({ right, must, message }) => ({ right, must: plainIn(must), message }));
  return (principals, right) => {
    // Each has a name of its own for its member, so that nobody passes with the ID of another one (rule 28).
    // `Array.from` also visits a hole in the list, which is then somebody who may do nothing.
    const asking = Array.from(principals, (principal, index) =>
      // Each has a name of its own for its member, so that nobody passes with the ID of another one (rule 28).
      askersOf(principal).map((asker) => ({ ...asker, param: index === 0 ? "member" : `member${index + 1}` })),
    ).flat();
    const sides = asking.map(({ roles: names, isSystem = false, param }): Side => {
      const grants = names
        .flatMap((role) => granted.get(role) ?? (isSystem ? grantedToPlugins.get(role) : undefined) ?? [])
        .filter((grant) => grant.right === right);
      return { parts: joined(grants.map(({ part }) => part)).map(naming(param)) };
    });
    const must = restricted
      .filter((one) => one.right === right)
      .flatMap((one) => asking.map(({ param }): Must => ({ must: renamed(one.must, param), message: one.message })));
    const never = sides.length === 0 || sides.some(({ parts }) => parts.length === 0);
    const all = [
      ...sides.map(({ parts }) => ({ or: parts.map(({ before }) => before) })),
      ...must.map((one) => one.must),
    ];
    const members = asking.flatMap(({ param, member }) => (member === undefined ? [] : [[param, member] as const]));
    const known = Object.fromEntries(members.map(([param]) => [param, knownParams.member]));
    return frozen({
      ...{ never, sides, must, where: never ? { or: [] } : { and: all } },
      params: paramsOf(known, "access", Object.fromEntries(members)).params,
    });
  };
}

interface Asker {
  /** Only then a role can be that of a plugin: whoever gives out roles to people must not give out its rights. */
  readonly isSystem?: boolean;
  readonly roles: readonly string[];
  readonly member?: string;
}
const nobody: Asker = { roles: [] };
const longestChain = 3;

/** One for each side. For an agent, its person and each agent of the chain, all with this person as the member (rule 31). */
function askersOf(principal: Principal): readonly Asker[] {
  switch (principal?.kind) {
    case "member":
      return [{ roles: rolesOf(principal), member: principal.member }];
    case "service":
      return [{ roles: rolesOf(principal) }];
    case "system":
      return [{ roles: rolesOf(principal), isSystem: true }];
    case "agent": {
      const { chain, actsFor } = principal;
      if (!isPerson(actsFor) || !Array.isArray(chain) || chain.length === 0 || chain.length > longestChain) {
        return [nobody];
      }
      return [actsFor, ...chain].map((one) => ({ roles: rolesOf(one), member: actsFor.member }));
    }
    default:
      return [nobody];
  }
}

const rolesOf = (one: { readonly roles: readonly string[] } | undefined) =>
  Array.isArray(one?.roles) ? one.roles : [];

/** A service, a system role or another agent is none, whatever else it says. */
function isPerson(given: unknown): given is Person {
  if (typeof given !== "object" || given === null || ("kind" in given && given.kind !== "member")) {
    return false;
  }
  const member = "member" in given ? given.member : undefined;
  return member !== undefined && paramsOf(knownParams, "access", { member }).refused.length === 0;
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
