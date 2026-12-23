// Random conditions about related records, answered by `holds` and by the rules read directly (RFC 21 rules 12 to 17,
// 34, 35 and 37).
// Nothing here uses the code under test to work out an answer: otherwise both would have the same mistake.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type Amount,
  type CheckedCondition,
  checkedParams,
  holds,
  type Item,
  type Kind,
  type Loaded,
  type Params,
  plainOf,
  type Way,
} from "@unpublished/conditions";
import type { Ref } from "@unpublished/contracts";
import { app, type Random, randomFrom } from "./support/helpdesk.ts";

type Truth = boolean | "unknown";
type Name = "ticket" | "customer" | "task";
type Link = "ticket" | "customer";
/** Each has a name, an amount, and links to others. Null is an empty field. */
interface Row {
  readonly name: string | null;
  readonly fee: Amount | null;
  readonly links: Readonly<Partial<Record<Link, Row | null>>>;
  readonly isShown: boolean | null;
}
interface World {
  readonly kind: Kind;
  readonly rows: Readonly<Record<Name, readonly Row[]>>;
  readonly params: Readonly<Record<string, Item | undefined>>;
  /** Whether hidden records are left out, as they are to be. */
  readonly isHiding: boolean;
}
/** `from` stands for all of these that link to this one. */
type Relation = { readonly to: Link } | { readonly from: Name };

/** A ticket links to a customer, and a task to a ticket and to a customer of its own. */
const links: Readonly<Record<Name, readonly Link[]>> = {
  customer: [],
  ticket: ["customer"],
  task: ["ticket", "customer"],
};
const relations: Readonly<Record<Name, readonly Relation[]>> = {
  customer: [{ from: "ticket" }, { from: "task" }],
  ticket: [{ to: "customer" }, { from: "task" }],
  task: [{ to: "ticket" }, { to: "customer" }],
};
const names: readonly Name[] = ["customer", "ticket", "task"];
const collection = (name: Name): Ref => app(`col_${name}`);
const linkField = (link: Link): Ref => app(`fld_${link}`);
/** The name in an ID such as "col_task". */
const nameIn = (id: string) => id.slice("col_".length);
const nameField = app("fld_name");
const feeField = app("fld_fee");
const shownField = app("fld_shown");

const amountFrom = (random: Random): Amount => ({ amount: random(["9", "100"]), currency: random(["EUR", "USD"]) });

function worldFrom(random: Random, kind: Kind): World {
  const isShown = () => random([true, true, true, false, null]);
  const name = () => random(["a", "b", null]);
  const several = <T>(make: () => T) => Array.from({ length: random([0, 1, 2, 3]) }, make);
  const oneOf = (rows: readonly Row[]) => (rows.length === 0 ? null : random([null, ...rows, ...rows]));
  const row = (to: Row["links"]): Row => ({
    ...{ name: name(), isShown: isShown(), links: to },
    fee: random([null, amountFrom(random), amountFrom(random)]),
  });
  const customer = several(() => row({}));
  const ticket = several(() => row({ customer: oneOf(customer) }));
  const task = several(() => row({ ticket: oneOf(ticket), customer: oneOf(customer) }));
  const params = { known: random(["a", "b"]), limit: amountFrom(random), empty: "", missing: undefined };
  return { kind, rows: { customer, ticket, task }, params, isHiding: true };
}

/** The place of a row in its list is its ID. */
const idOf = (world: World, link: Link, row: Row) => `${link}${world.rows[link].indexOf(row)}`;

function comparisonFrom(random: Random, world: World, name: Name): CheckedCondition {
  const target = random([undefined, ...links[name]]);
  if (target !== undefined) {
    const field = { field: linkField(target), form: "id", collection: collection(target) } as const;
    return random([
      { ...field, op: "isEmpty" },
      { ...field, op: "eq", value: `${target}0` },
      { ...field, op: "in", value: [`${target}0`, `${target}1`] },
    ] as const);
  }
  if (random([true, false])) {
    return amountComparisonFrom(random, world);
  }
  const value =
    world.kind === "access" ? random(["a", { param: "known" }, { param: "empty" }, { param: "missing" }]) : "a";
  return random([
    { field: nameField, op: "isEmpty", form: "text" },
    { field: nameField, op: "eq", form: "text", value },
    { field: nameField, op: "gt", form: "text", value },
    { field: nameField, op: "contains", form: "text", value },
    { field: nameField, op: "startsWith", form: "text", value },
  ] as const);
}

function amountComparisonFrom(random: Random, { kind }: World): CheckedCondition {
  const amount = amountFrom(random);
  const value = kind === "access" ? random([amount, { param: "limit" }, { param: "missing" }]) : amount;
  const about = { field: feeField, form: "decimal", isAmount: true } as const;
  return random([
    { ...about, op: "isEmpty" },
    { ...about, op: "lte", value },
    { ...about, op: "gt", value },
    { field: { currencyOf: feeField }, op: "eq", form: "text", value: "EUR" },
  ] as const);
}

function conditionFrom(random: Random, world: World, name: Name, levels: number, depth: number): CheckedCondition {
  const kinds = ["comparison", "and", "or", "not", ...(depth === 0 ? [] : ["relation", "relation", "relation"])];
  const what = levels === 0 ? "comparison" : random(kinds);
  if (what === "comparison") {
    return comparisonFrom(random, world, name);
  }
  if (what === "relation") {
    const relation = random(relations[name]);
    const other = "to" in relation ? relation.to : relation.from;
    const inner = conditionFrom(random, world, other, levels - 1, depth - 1);
    const way =
      "to" in relation
        ? { to: linkField(relation.to) }
        : { from: { collection: collection(other), field: linkField(name as Link) } };
    const word = "to" in relation ? "some" : random(["some", "every", "none"]);
    return { relation: way, collection: collection(other), [word]: inner } as unknown as CheckedCondition;
  }
  const part = () => conditionFrom(random, world, name, levels - 1, depth);
  return (what === "not" ? { not: part() } : { [what]: [part(), part()] }) as unknown as CheckedCondition;
}

/** Rule 14: `and` is false if one is false, `or` is true if one is true, and otherwise unknown wins. */
const joined = (parts: readonly Truth[], isAnd: boolean): Truth =>
  parts.includes(!isAnd) ? !isAnd : parts.includes("unknown") ? "unknown" : isAnd;
const opposite = (truth: Truth): Truth => (truth === "unknown" ? truth : !truth);

/** Rules 12 to 17, read directly. */
function truthOf(world: World, row: Row, condition: CheckedCondition, seen: Set<string>): Truth {
  if ("not" in condition) {
    const inner = truthOf(world, row, condition.not, seen);
    if ("relation" in condition.not) {
      seen.add(`not ${wordOf(condition.not)} ${inner}`);
    }
    return opposite(inner);
  }
  if ("and" in condition || "or" in condition) {
    const parts = "and" in condition ? condition.and : condition.or;
    return joined(
      parts.map((part) => truthOf(world, row, part, seen)),
      "and" in condition,
    );
  }
  if (!("relation" in condition)) {
    return compared(world, row, condition, seen);
  }
  const truth = ofRelated(world, row, condition, seen);
  seen.add(`${wordOf(condition)} ${truth}`);
  return truth;
}
/** All of them, hidden ones too. */
function relatedTo(world: World, row: Row, way: Way): readonly Row[] {
  if ("to" in way) {
    const one = row.links[nameIn(way.to.id) as Link];
    return one ? [one] : [];
  }
  const { collection: other, field } = way.from;
  return world.rows[nameIn(other.id) as Name].filter((one) => one.links[nameIn(field.id) as Link] === row);
}
type OfRelation = Extract<CheckedCondition, { collection: Ref; relation: unknown }>;
const wordOf = (condition: OfRelation) => ("some" in condition ? "some" : "every" in condition ? "every" : "none");
const counts = (world: World, row: Row) => !world.isHiding || row.isShown === true;

function ofRelated(world: World, row: Row, condition: OfRelation, seen: Set<string>): Truth {
  const isTo = "to" in condition.relation;
  const all = relatedTo(world, row, condition.relation);
  const related = all.filter((one) => counts(world, one));
  // Rule 16: what is asked about a customer who does not count is unknown. Rule 13: so is everything about nobody.
  if ((isTo && all.length > related.length) || (world.kind === "access" && related.length === 0)) {
    return "unknown";
  }
  const inner = "some" in condition ? condition.some : "every" in condition ? condition.every : condition.none;
  const parts = related.map((one) => truthOf(world, one, inner, seen));
  const truth = joined(parts, "every" in condition);
  return "none" in condition ? opposite(truth) : truth;
}

type Comparison = Extract<CheckedCondition, { form: unknown }>;
function compared(world: World, row: Row, condition: Comparison, seen: Set<string>): Truth {
  const { field, op, collection: target, value, isAmount } = condition;
  if ("currencyOf" in field) {
    return row.fee === null ? (world.kind === "filter" ? false : "unknown") : row.fee.currency === value;
  }
  assert.ok("id" in field);
  const link = nameIn(field.id) as Link;
  const linked = target === undefined ? undefined : row.links[link];
  if (world.kind === "filter" && linked && !counts(world, linked)) {
    return "unknown"; // Rule 17.
  }
  const own = isAmount ? row.fee : target === undefined ? row.name : linked ? idOf(world, link, linked) : null;
  if (op === "isEmpty") {
    return own === null;
  }
  const given = typeof value === "object" && "param" in value ? world.params[value.param] : value;
  // The names have one letter, so both say the same as "eq". Only a param is ever empty here.
  const isPart = op === "contains" || op === "startsWith";
  const other = isPart && given === "" ? undefined : given;
  if (isPart && given === "") {
    seen.add("an empty param");
  }
  if (other === undefined) {
    seen.add("a param without a value");
  }
  if (own === null || other === undefined) {
    return world.kind === "filter" ? false : "unknown";
  }
  if (typeof own === "object") {
    const { amount, currency } = other as Amount;
    if (own.currency !== currency) {
      seen.add(`another currency for ${world.kind}`);
      return "unknown"; // Rule 34.
    }
    return op === "lte" ? Number(own.amount) <= Number(amount) : Number(own.amount) > Number(amount);
  }
  return op === "eq" || isPart
    ? own === other
    : op === "gt"
      ? own > `${other}`
      : (other as readonly string[]).includes(own);
}

/** The row as `holds` takes it. It gives hidden rows too: the condition has to leave them out. */
function loaded(world: World, row: Row, params: Params): Loaded {
  return {
    value: (field) => {
      assert.ok("id" in field);
      if (field.id === nameField.id) {
        return row.name;
      }
      if (field.id === feeField.id) {
        return row.fee;
      }
      if (field.id === shownField.id) {
        return row.isShown;
      }
      const link = nameIn(field.id) as Link;
      const linked = row.links[link];
      return linked ? idOf(world, link, linked) : null;
    },
    has: (relation, condition) =>
      relatedTo(world, row, relation).some((one) => holds(condition, loaded(world, one, params), params)),
  };
}

test("RFC 21 rules 12 to 17, 34, 35 and 37: 1,500 random conditions about related records give the answer of the rules", () => {
  const random = randomFrom(358);
  const seen = new Set<string>();
  for (let count = 0; count < 1500; count += 1) {
    const world = worldFrom(random, random(["filter", "access"] as const));
    const name = random(names);
    const condition = conditionFrom(random, world, name, 4, 2);
    const params: Params = { [checkedParams]: world.params };
    const isShown = () => ({ field: shownField, op: "eq", form: "boolean", value: true }) as const;
    const plain = plainOf({ kind: world.kind, condition }, isShown);
    for (const row of world.rows[name]) {
      const expected = truthOf(world, row, condition, seen) === true;
      const actual = holds(plain, loaded(world, row, params), params);
      assert.equal(actual, expected, JSON.stringify({ world, condition, row }, null, 1));
      if (expected !== (truthOf({ ...world, isHiding: false }, row, condition, new Set()) === true)) {
        seen.add(`a hidden record would change the answer for ${world.kind}`);
      }
      seen.add(`${world.kind} ${actual}`);
    }
  }
  const words = ["some", "every", "none"].flatMap((word) => [word, `not ${word}`]);
  const needed = [
    ...words.flatMap((word) => [`${word} true`, `${word} false`, `${word} unknown`]),
    ...["filter", "access"].flatMap((kind) => [
      ...[`${kind} true`, `${kind} false`],
      `a hidden record would change the answer for ${kind}`,
      `another currency for ${kind}`,
    ]),
    "a param without a value",
    "an empty param",
  ];
  assert.deepEqual(
    needed.filter((what) => !seen.has(what)),
    [],
  );
});
