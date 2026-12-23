// The plain form of a condition: only "and", "or" and comparisons, and no "not" (RFC 21 rules 20 to 22 and 25).
import type { Form } from "@unpublished/contracts";
import type { Checked, CheckedCondition, Item, Kind, Operator, Param, Part } from "./condition.ts";

export type Opposite = "isPresent" | "ne" | "notIn" | "notContains" | "notStartsWith";

/** An empty field, or a param without a value, passes no comparison but `isEmpty`, also none of the opposites. */
export type Plain =
  | { readonly and: readonly Plain[] }
  | { readonly or: readonly Plain[] }
  | {
      readonly field: Part;
      readonly op: Operator | Opposite;
      readonly form: Form;
      readonly value?: Item | readonly Item[] | Param;
    };

const opposites: Readonly<Record<Operator, Operator | Opposite>> = {
  isEmpty: "isPresent",
  eq: "ne",
  in: "notIn",
  lt: "gte",
  lte: "gt",
  gt: "lte",
  gte: "lt",
  contains: "notContains",
  startsWith: "notStartsWith",
};

export function plainOf({ kind, condition }: Checked): Plain {
  return turned(kind, condition, false);
}

/** The condition, or with `isNot` its opposite. */
function turned(kind: Kind, condition: CheckedCondition, isNot: boolean): Plain {
  if ("not" in condition) {
    return turned(kind, condition.not, !isNot);
  }
  if ("and" in condition || "or" in condition) {
    const parts = ("and" in condition ? condition.and : condition.or).map((part) => turned(kind, part, isNot));
    return "and" in condition === isNot ? { or: parts } : { and: parts };
  }
  // For a filter, also the link itself tells of the record behind it, which may be hidden (rule 17).
  if ("relation" in condition || (kind === "filter" && condition.collection !== undefined)) {
    throw new TypeError("A condition about related records cannot be answered yet.");
  }
  const { collection: _, ...comparison } = condition;
  if (!isNot) {
    return comparison;
  }
  const { field, op, form } = comparison;
  const opposite: Plain = { ...comparison, op: opposites[op] };
  // Whoever looks for something counts a gap as different. For access, nobody knows what stands there.
  return kind === "filter" && op !== "isEmpty" ? { or: [opposite, { field, op: "isEmpty", form }] } : opposite;
}

/** Tells the fields of one collection apart. No name of a system field has a dot. */
export const keyOf = (part: Part): string => ("system" in part ? part.system : `${part.owner}.${part.id}`);

/** The fields that a plain form uses, each once. */
export function needsOf(plain: Plain): { readonly fields: readonly Part[] } {
  const fields = new Map<string, Part>();
  const collect = (part: Plain): void => {
    if ("field" in part) {
      fields.set(keyOf(part.field), part.field);
    } else {
      ("and" in part ? part.and : part.or).forEach(collect);
    }
  };
  collect(plain);
  return { fields: [...fields.values()] };
}
