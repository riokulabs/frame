// Whether a record fits a condition, read directly from the rules (RFC 21 rules 12 to 19, 34 and 35).
// Nothing here uses the code under test to work out an answer: otherwise both would have the same mistake.
import type { Amount, CheckedCondition, ExactOperator, Item, Kind, Way } from "@unpublished/conditions";
import type { Form, Ref } from "@unpublished/contracts";
import { amounts, type Link, type Name, type Row, smallOf, type World, written } from "./worlds.ts";

type Truth = boolean | "unknown";
export interface Asked {
  readonly kind: Kind;
  readonly world: World;
  /** One that is undefined has no value. */
  readonly params: Readonly<Record<string, Item | readonly Item[] | undefined>>;
  /** What came up on the way. */
  readonly seen: Set<string>;
}
type Comparison = Extract<CheckedCondition, { form: Form }>;
type Relation = Extract<CheckedCondition, { relation: Way }>;

/** Rule 14: one part that is false decides `and`, one that is true decides `or`, and otherwise unknown wins. */
const joined = (parts: readonly Truth[], isAnd: boolean): Truth =>
  parts.includes(!isAnd) ? !isAnd : parts.includes("unknown") ? "unknown" : isAnd;
const opposite = (truth: Truth): Truth => (truth === "unknown" ? truth : !truth);

export function truthOf(asked: Asked, row: Row, condition: CheckedCondition): Truth {
  if ("not" in condition) {
    const inner = truthOf(asked, row, condition.not);
    asked.seen.add(`not ${inner}`);
    return opposite(inner);
  }
  if ("and" in condition || "or" in condition) {
    const isAnd = "and" in condition;
    return joined(
      (isAnd ? condition.and : condition.or).map((part) => truthOf(asked, row, part)),
      isAnd,
    );
  }
  return "relation" in condition ? ofRelated(asked, row, condition) : compared(asked, row, condition);
}

const withoutSigns = { ieq: "eq", icontains: "contains", istartsWith: "startsWith" } as const;

const nameIn = ({ id }: Ref) => id.replace(/^(?:col|fld)_/, "");
/** Rule 16. */
const counts = (row: Row) => row.values.fld_shown === true;

/** All of them, hidden ones too. */
export function relatedTo(world: World, row: Row, way: Way): readonly Row[] {
  if ("to" in way && nameIn(way.to) === "watchers") {
    return row.watchers;
  }
  if ("to" in way) {
    const one = row.links[nameIn(way.to) as Link];
    return one ? [one] : [];
  }
  const { collection, field } = way.from;
  if (nameIn(field) === "watchers") {
    return world.ticket.filter(({ watchers }) => watchers.includes(row));
  }
  return world[nameIn(collection) as Name].filter((one) => one.links[nameIn(field) as Link] === row);
}

function ofRelated(asked: Asked, row: Row, condition: Relation): Truth {
  const word = "some" in condition ? "some" : "every" in condition ? "every" : "none";
  const all = relatedTo(asked.world, row, condition.relation);
  const related = all.filter(counts);
  // Of several links, those to hidden records are as good as not there.
  const isHidden = "to" in condition.relation && condition.several === undefined && all.length > related.length;
  let truth: Truth = "unknown"; // Rule 16 about one that does not count, and rule 13 about none at all.
  if (!isHidden && (asked.kind === "filter" || related.length > 0)) {
    const inner = (condition as unknown as Record<string, CheckedCondition>)[word] as CheckedCondition;
    const parts = related.map((one) => truthOf(asked, one, inner));
    truth = word === "none" ? opposite(joined(parts, false)) : joined(parts, word === "every");
  }
  asked.seen.add(`${word} ${truth}`);
  if (condition.several) {
    asked.seen.add(`${"to" in condition.relation ? "watchers" : "watched"} ${word} ${truth}`);
  }
  return truth;
}

function compared(asked: Asked, row: Row, { field, op, value, isAmount, collection }: Comparison): Truth {
  const { kind, params, seen } = asked;
  if ("id" in field && nameIn(field) === "watchers") {
    return !row.watchers.some(counts);
  }
  const isAboutCurrency = "currencyOf" in field;
  const name = isAboutCurrency ? "fee" : "id" in field ? nameIn(field) : "";
  const linked = collection === undefined ? undefined : row.links[name as Link];
  if (kind === "filter" && linked && !counts(linked)) {
    seen.add("a link to a hidden record");
    return "unknown"; // Rule 17.
  }
  const saved = collection === undefined ? (row.values[`fld_${name}`] ?? null) : (linked?.id ?? null);
  const own = isAboutCurrency ? ((saved as Amount | null)?.currency ?? null) : saved;
  if (op === "isEmpty") {
    return own === null;
  }
  const isParam = typeof value === "object" && "param" in value;
  const given = isParam ? params[value.param] : value;
  const isEmptyPart = isParam && given === "" && (op === "contains" || op === "startsWith");
  if (isEmptyPart) {
    seen.add(`an empty param for ${op}`);
  }
  const other = isEmptyPart ? undefined : given;
  if (other === undefined) {
    seen.add("a param without a value");
  }
  if (own === null || other === undefined) {
    return kind === "filter" ? false : "unknown"; // Rules 12 and 13.
  }
  if (isAmount && (own as Amount).currency !== (other as Amount).currency) {
    seen.add(`another currency for ${kind}`);
    return "unknown"; // Rule 34, for both kinds.
  }
  if (op === "ieq" || op === "icontains" || op === "istartsWith") {
    seen.add(op);
    return passes(withoutSigns[op], smallOf(`${own}`), smallOf(`${other}`), String);
  }
  const place = (item: Item): number | string => {
    const order = isAmount ? amounts : isAboutCurrency ? undefined : written[name]?.order;
    const one = isAmount ? (item as Amount).amount : item;
    return order === undefined ? `${one}` : order.findIndex((same) => same.some((each) => Object.is(each, one)));
  };
  return passes(op, own, other, place);
}

function passes(
  op: Exclude<ExactOperator, "isEmpty">,
  own: Item,
  other: Item | readonly Item[],
  place: (item: Item) => number | string,
): boolean {
  if (op === "in") {
    return (other as readonly Item[]).some((item) => place(item) === place(own));
  }
  const [a, b] = [place(own), place(other as Item)];
  const [characters, wanted] = [[...`${own}`], [...`${other}`]];
  const standsAt = (at: number) => wanted.every((character, index) => characters[at + index] === character);
  const all: Record<Exclude<ExactOperator, "isEmpty" | "in">, () => boolean> = {
    eq: () => a === b,
    lt: () => a < b,
    lte: () => a <= b,
    gt: () => a > b,
    gte: () => a >= b,
    contains: () => characters.some((_, at) => standsAt(at)),
    startsWith: () => standsAt(0),
  };
  return all[op]();
}
