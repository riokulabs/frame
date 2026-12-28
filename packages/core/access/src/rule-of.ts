// The one rule that a right gives to whoever asks (RFC 22 rules 27 to 30).
import { type Params, type Plain, plainOf } from "@unpublished/conditions";
import type { Ref } from "@unpublished/contracts";
import { paramsOf } from "@unpublished/schema";
import { writtenOut } from "./expand.ts";
import { knownParams, type ReadCondition } from "./read-function.ts";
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
  /**
   * Whether a condition compares with the member, wherever it stands. If not, everybody with the same roles gets the same
   * from it.
   */
  readonly namesMember: boolean;
}
export type RuleOf = (principals: readonly Principal[], right: string) => Rule;
/**
 * The rule for reading what a record of this collection was before. A grant counts only if it has no condition or says
 * `history: true`, and nobody gets past a restriction that does not say it.
 */
export type PastOf = (principals: readonly Principal[], collection: Ref) => Rule;

/**
 * For one try of an action: the same rule for the same question, without working it out again. A rule never changes, so all can share it.
 * The key is everything that is known of whoever asks, because their member stands in the rule: somebody else with the same roles gets
 * one of their own.
 */
export function onceEach(ruleOf: RuleOf): RuleOf {
  const known = new Map<string, Rule>();
  return (principals, right) => {
    const key = JSON.stringify([right, principals]);
    const rule = known.get(key) ?? ruleOf(principals, right);
    known.set(key, rule);
    return rule;
  };
}

type Roles = ReadonlyMap<string, readonly ReadGrant[]>;
interface Written {
  readonly roles: Roles;
  /** Those of the plugins. Only a system role can be one of them. */
  readonly pluginRoles: Roles;
  readonly restrictions: readonly ReadRestriction[];
  readonly shown: (collection: Ref) => Plain;
  /** The name of the right for reading this collection. */
  readonly readingOf: (collection: Ref) => string;
}

export function rulesOf({ roles, pluginRoles, restrictions, shown, readingOf }: Written): {
  readonly ruleOf: RuleOf;
  readonly pastOf: PastOf;
} {
  const grantsOf = ({ roles: names, isSystem = false }: SideRoles, right: string) =>
    names
      .flatMap((role) => roles.get(role) ?? (isSystem ? pluginRoles.get(role) : undefined) ?? [])
      .filter((grant) => grant.right === right);
  const restricted = Map.groupBy(restrictions, ({ right }) => right);
  /** The rule for reading, as one side has it. What it follows itself is not written out yet (rule 14). */
  const readingFor = (asker: SideRoles) => (collection: Ref) => {
    const right = readingOf(collection);
    const all = (restricted.get(right) ?? []).map(({ must }) => must.condition);
    return { and: [{ or: grantsOf(asker, right).map(({ before }) => before.condition) }, ...all] };
  };
  // A copy, because freezing would reach what the caller gave.
  const plainIn = (condition: ReadCondition["condition"]) =>
    frozen(JSON.parse(JSON.stringify(plainOf({ kind: "access", condition }, shown))) as Plain);
  // Once for all requests, unless it depends on the roles of whoever asks.
  const ready = new Map<ReadCondition, Plain>();
  const plainFor = (asker: SideRoles, one: ReadCondition): Plain => {
    if (one.size.readable.length > 0) {
      return plainIn(writtenOut(one.condition, readingFor(asker)));
    }
    const plain = ready.get(one) ?? plainIn(one.condition);
    ready.set(one, plain);
    return plain;
  };
  /**
   * The names that no list has are left out, because anybody can have such a role from before. A role without a grant for the right
   * that is asked for stays: with `isReadable()`, what it opens elsewhere counts too.
   */
  const isKnown = (name: string, isSystem: boolean) => roles.has(name) || (isSystem && pluginRoles.has(name));
  const sidesOf = (principals: readonly Principal[]): readonly AskingSide[] =>
    // `Array.from` also visits a hole in the list, which is then somebody who may do nothing.
    Array.from(principals, (principal, index) =>
      askersOf(principal).map(({ roles: names, isSystem = false, member }) => ({
        ...{ isSystem, member, roles: [...new Set(names)].filter((name) => isKnown(name, isSystem)) },
        // Each has a name of its own for its member, so that nobody passes with the ID of another one (rule 28).
        param: index === 0 ? "member" : `member${index + 1}`,
      })),
    ).flat();
  const shapeFrom = (
    asking: readonly AskingSide[],
    right: string,
    counts: (grant: ReadGrant) => boolean,
  ): RuleShape => {
    const sides = asking.map((asker): Side => {
      // Before those with the same condition are joined, so that no field comes from one that does not count.
      const grants = grantsOf(asker, right).filter(counts);
      const parts = grants.map(
        ({ before, after, fields }): Part => ({
          before: plainFor(asker, before),
          ...(after === undefined ? {} : { after: plainFor(asker, after) }),
          fields,
        }),
      );
      return { parts: joined(parts).map(naming(asker.param)) };
    });
    const must = (restricted.get(right) ?? []).flatMap((one) =>
      asking.map((asker): Must => ({ must: renamed(plainFor(asker, one.must), asker.param), message: one.message })),
    );
    const never = sides.length === 0 || sides.some(({ parts }) => parts.length === 0);
    const all = [
      ...sides.map(({ parts }) => ({ or: parts.map(({ before }) => before) })),
      ...must.map((one) => one.must),
    ];
    const conditions = [
      ...sides.flatMap(({ parts }) => parts.flatMap(({ before, after }) => (after ? [before, after] : [before]))),
      ...must.map((one) => one.must),
    ];
    return frozen({
      ...{ never, sides, must, where: never ? { or: [] } : { and: all } },
      namesMember: conditions.some(hasParam),
    });
  };
  const kept = new KeptShapes();
  /** Any other right has no grant, so there is nothing to keep. */
  const rights = new Set([...roles.values(), ...pluginRoles.values()].flat().map(({ right }) => right));
  const ruleFrom = (
    principals: readonly Principal[],
    right: string,
    kind: "now" | "past",
    counts: (grant: ReadGrant) => boolean,
  ): Rule => {
    const asking = sidesOf(principals); // Read once: the key and the rule come from the same list.
    const make = () => shapeFrom(asking, right, counts);
    const shape = rights.has(right) ? kept.shapeFor(asking, `${kind} ${right}`, make) : make();
    const members = asking.flatMap(({ param, member }) => (member === undefined ? [] : [[param, member] as const]));
    const known = Object.fromEntries(members.map(([param]) => [param, knownParams.member]));
    // Who asks stands only here, and is never kept.
    return Object.freeze({ ...shape, params: frozen(paramsOf(known, "access", Object.fromEntries(members)).params) });
  };
  return {
    ruleOf: (principals, right) => ruleFrom(principals, right, "now", () => true),
    pastOf(principals, collection) {
      const right = readingOf(collection);
      const isOpen = (restricted.get(right) ?? []).every(({ opensPast }) => opensPast);
      return ruleFrom(principals, right, "past", ({ opensPast }) => isOpen && opensPast);
    },
  };
}

type SideRoles = Pick<Asker, "roles" | "isSystem">;
interface Asker {
  /** Only then a role can be that of a plugin: whoever gives out roles to people must not give out its rights. */
  readonly isSystem?: boolean;
  readonly roles: readonly string[];
  readonly member?: string;
}
/** One side of whoever asks, as a rule sees it. */
interface AskingSide {
  readonly isSystem: boolean;
  readonly member: string | undefined;
  /** Each once, and only those that there are. */
  readonly roles: readonly string[];
  /** Under which name the conditions know its member. */
  readonly param: string;
}
/** What follows from the roles alone. */
type RuleShape = Omit<Rule, "params">;

/** How many sets of roles are remembered. An app has as many as its people have combinations of roles. */
const mostSets = 200;

/** The rules that were worked out, by the sides of whoever asked and then by the right. The set that nobody used for longest goes first. */
class KeptShapes {
  readonly #bySides = new Map<string, Map<string, RuleShape>>();

  /** If `make` throws, nothing is kept. */
  shapeFor(asking: readonly AskingSide[], question: string, make: () => RuleShape): RuleShape {
    // As JSON, so that no name of a role can look like two. The ID of the member is not in it, only whether there is one.
    const key = JSON.stringify(
      asking.map(({ param, isSystem, member, roles }) => [param, isSystem, member !== undefined, roles]),
    );
    const known = this.#bySides.get(key);
    const found = known?.get(question);
    const shape = found ?? make();
    const shapes = known ?? new Map<string, RuleShape>();
    shapes.set(question, shape);
    this.#bySides.delete(key);
    this.#bySides.set(key, shapes);
    if (this.#bySides.size > mostSets) {
      const [oldest] = this.#bySides.keys();
      this.#bySides.delete(oldest ?? "");
    }
    return shape;
  }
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

/**
 * Each side as somebody who has its roles and is no member. What compares with the member is unknown to them, so they get
 * no more than the ones that were given. Whoever may do nothing, such as an agent without a person, stays so.
 */
export const withoutMember = (principals: readonly Principal[]): readonly Principal[] =>
  Array.from(principals, askersOf)
    .flat()
    .map(({ roles, isSystem = false }) => ({
      kind: isSystem ? "system" : "service",
      roles: [...new Set(roles)].toSorted(),
    }));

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

/** The member is the only param that a rule has. */
function hasParam(plain: Plain): boolean {
  if ("and" in plain || "or" in plain) {
    return ("and" in plain ? plain.and : plain.or).some(hasParam);
  }
  if ("some" in plain || "none" in plain) {
    return hasParam("some" in plain ? plain.some : plain.none);
  }
  return "isMissing" in plain || (typeof plain.value === "object" && "param" in plain.value);
}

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
