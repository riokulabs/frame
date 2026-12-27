// Conditions by chance about the records of `worlds.ts`, and each single comparison that there is.
import type { Amount, CheckedCondition, Item, Kind, Operator, Param, Way } from "@unpublished/conditions";
import type { Form } from "@unpublished/contracts";
import type { Pick } from "./generated-ties.ts";
import {
  amounts,
  col,
  currencies,
  fieldsOf,
  fld,
  idOf,
  type Link,
  links,
  type Name,
  names,
  written,
} from "./worlds.ts";

type Value = Item | readonly Item[];
type Params = Record<string, Value | undefined>;
export interface Case {
  readonly kind: Kind;
  readonly name: Name;
  readonly condition: CheckedCondition;
  readonly params: Params;
}

const orders = ["lt", "lte", "gt", "gte"] as const;
const operatorsFor = (form: Form): readonly Operator[] => [
  ...(["isEmpty", "eq"] as const),
  ...(form === "boolean" ? [] : (["in"] as const)),
  ...(form === "boolean" || form === "id" ? [] : orders),
  ...(form === "text" ? (["contains", "startsWith"] as const) : []),
];
/** Only for a `string` and in a filter (RFC 28 rules 18 and 19). Of the fields here, that is `name`. */
const withoutSigns = ["ieq", "icontains", "istartsWith"] as const;
/** Nobody can write an empty text there: it would be in every one (rule 5). A param can be one (rule 13). */
const isAsked = (op: Operator, item: Item) =>
  item !== "" || !["contains", "startsWith", "icontains", "istartsWith"].includes(op);

/** Each field with each operator and each value, and its opposite. */
export function singleComparisons(): readonly CheckedCondition[] {
  const all: CheckedCondition[] = [];
  const add = (about: object, op: Operator, value?: Value) => {
    const condition = { ...about, op, ...(value === undefined ? {} : { value }) } as unknown as CheckedCondition;
    all.push(condition, { not: condition });
  };
  for (const [name, { form, order }] of Object.entries(written)) {
    const about = { field: fld(name), form };
    const items = order.flat();
    for (const op of operatorsFor(form).filter((one) => one !== "isEmpty" && one !== "in")) {
      for (const item of items.filter((one) => isAsked(op, one))) {
        add(about, op, item);
      }
    }
    add(about, "isEmpty");
    if (form !== "boolean") {
      for (const list of [[], ...items.map((item, at) => [item, items[(at + 3) % items.length] as Item])]) {
        add(about, "in", list);
      }
    }
  }
  add({ field: fld("fee"), form: "decimal", isAmount: true }, "isEmpty");
  for (const currency of currencies) {
    const about = { field: { currencyOf: fld("fee") }, form: "text" };
    add(about, "eq", currency);
    add(about, "in", [currency]);
    for (const amount of amounts.flat()) {
      for (const op of orders) {
        add({ field: fld("fee"), form: "decimal", isAmount: true }, op, { amount: `${amount}`, currency });
      }
    }
  }
  return all;
}

export function caseFrom(pick: Pick): Case {
  const kind = pick(["filter", "access"] as const);
  const name = pick(names);
  const params: Params = {};
  return { kind, name, params, condition: conditionFrom({ pick, kind, params }, name, 4, 2) };
}

interface Making {
  readonly pick: Pick;
  readonly kind: Kind;
  readonly params: Params;
}

/** A relation of the collection in either direction, and what is asked of the records behind it. */
function relationFrom({ pick }: Making, name: Name) {
  const back = names.filter((other) => (links[other] as readonly Name[]).includes(name));
  const [other, isTo, field = isTo ? other : name] = pick<readonly [Name, boolean, "watchers"?]>([
    ...links[name].map((link) => [link, true] as const),
    ...back.map((one) => [one, false] as const),
    ...(name === "ticket" ? [["customer", true, "watchers"] as const] : []),
    ...(name === "customer" ? [["ticket", false, "watchers"] as const] : []),
  ]);
  const isSeveral = field === "watchers";
  const relation: Way = isTo ? { to: fld(field) } : { from: { collection: col(other), field: fld(field) } };
  const word = isTo && !isSeveral ? "some" : pick(["some", "every", "none"]);
  return { other, word, way: { relation, collection: col(other), ...(isSeveral && { several: true }) } };
}

function conditionFrom(making: Making, name: Name, levels: number, depth: number): CheckedCondition {
  const { pick } = making;
  const relations = depth === 0 ? [] : ["relation", "relation", "relation"];
  const what = levels === 0 ? "comparison" : pick(["comparison", "and", "or", "not", ...relations]);
  if (what === "comparison") {
    return comparisonFrom(making, name);
  }
  if (what === "relation") {
    const { other, way, word } = relationFrom(making, name);
    const inner = conditionFrom(making, other, levels - 1, depth - 1);
    return { ...way, [word]: inner } as unknown as CheckedCondition;
  }
  const part = () => conditionFrom(making, name, levels - 1, depth);
  return (what === "not"
    ? { not: part() }
    : { [what]: Array.from({ length: pick([0, 1, 2, 2, 3]) }, part) }) as unknown as CheckedCondition;
}

/** The value itself, or for access perhaps a param that stands for it or has none. */
function valueFrom({ pick, kind, params }: Making, value: Value, others: readonly Value[] = []): Value | Param {
  if (kind === "filter" || pick([true, false])) {
    return value;
  }
  const param = `param${Object.keys(params).length}`;
  params[param] = pick([value, value, undefined, ...others]);
  return { param };
}

function comparisonFrom(making: Making, name: Name): CheckedCondition {
  const { pick } = making;
  if (name === "ticket" && pick([true, false, false])) {
    return { field: fld("watchers"), op: "isEmpty", form: "id", collection: col("customer"), several: true };
  }
  const about = pick(["fee", "currency", ...links[name], ...fieldsOf(name), ...fieldsOf(name)]);
  if (about === "currency") {
    const field = { currencyOf: fld("fee") };
    return pick([
      { field, op: "eq", form: "text", value: pick(currencies) },
      { field, op: "in", form: "text", value: pick([[], [pick(currencies)], [pick(currencies), "EUR"]]) },
    ] as const);
  }
  if (about === "fee") {
    const op = pick(["isEmpty", ...orders] as const);
    const amount: Amount = { amount: `${pick(pick(amounts))}`, currency: pick(currencies) };
    const comparison = { field: fld("fee"), form: "decimal", isAmount: true, op } as const;
    return op === "isEmpty" ? comparison : { ...comparison, value: valueFrom(making, amount) };
  }
  const link = links[name].find((one: Link) => one === about);
  const { form = "id", order = [0, 1, 2, 3, 99].map((number) => [idOf(link ?? "ticket", number)]) } =
    written[about] ?? {};
  const op = pick([...operatorsFor(form), ...(about === "name" && making.kind === "filter" ? withoutSigns : [])]);
  const items = order.flat().filter((item) => isAsked(op, item));
  const comparison = { field: fld(about), form, op, ...(link === undefined ? {} : { collection: col(link) }) };
  if (op === "isEmpty") {
    return comparison;
  }
  const value = op === "in" ? pick([[], [pick(items)], [pick(items), pick(items)]]) : pick(items);
  return { ...comparison, value: valueFrom(making, value, form === "text" && op !== "in" ? [""] : []) };
}
