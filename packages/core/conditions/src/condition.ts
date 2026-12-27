// A condition as it is stored, and one that was checked against the model (RFC 21).
import type { FieldRef, Form, Ref, SystemField } from "@unpublished/contracts";

/** What somebody looks for, or what somebody may do. A gap in the data means something else in each. */
export type Kind = "filter" | "access";
export type Param = { readonly param: string };
/** Only amounts in the same currency are compared (rule 34). */
export type Amount = { readonly amount: string; readonly currency: string };
export type Item = string | number | boolean | Amount;
export type ExactOperator = "isEmpty" | "eq" | "in" | "lt" | "lte" | "gt" | "gte" | "contains" | "startsWith";
/** Capital letters and accents do not count. Only in a filter (RFC 28 rules 18 and 19). */
export type FoldedOperator = "ieq" | "icontains" | "istartsWith";
export type Operator = ExactOperator | FoldedOperator;
/** `currencyOf` for the currency of an amount, such as `fee.currency` (rule 36). */
export type Part = Ref | { readonly system: SystemField } | { readonly currencyOf: Ref };
/** A relation field of the collection, or one of another collection that points to it. */
export type Way = { readonly to: Ref } | { readonly from: FieldRef };

interface Comparison {
  readonly field: Part;
  readonly op: Operator;
  readonly value?: Item | readonly Item[] | Param;
}

/** With owners and IDs in place of names. */
export type Condition =
  | { readonly and: readonly Condition[] }
  | { readonly or: readonly Condition[] }
  | { readonly not: Condition }
  | Comparison
  | { readonly relation: Way; readonly some: Condition }
  | { readonly relation: Way; readonly every: Condition }
  | { readonly relation: Way; readonly none: Condition };

/** The same with the form of each field, and the collection to which each relation leads. */
export type CheckedCondition =
  | { readonly and: readonly CheckedCondition[] }
  | { readonly or: readonly CheckedCondition[] }
  | { readonly not: CheckedCondition }
  /**
   * `collection` for a relation field: the link itself is compared. `isAmount` for an amount of money, whose form is that
   * of its number: a param does not show that its value has a currency. `several` for a field with several links, which is
   * only asked whether it is empty.
   */
  | (Comparison & {
      readonly form: Form;
      readonly collection?: Ref;
      readonly isAmount?: true;
      readonly several?: true;
    })
  | (Related & { readonly some: CheckedCondition })
  | (Related & { readonly every: CheckedCondition })
  | (Related & { readonly none: CheckedCondition });

export interface Related {
  readonly relation: Way;
  readonly collection: Ref;
  /** The relation is a field with several links, on this side or on the other. */
  readonly several?: true;
}

export type Quantifier = "some" | "every" | "none";
/** What a condition asks of the related records, and of which of them. */
export function askedOfRelated(
  condition: Extract<CheckedCondition, { relation: Way }>,
): readonly [Quantifier, CheckedCondition] {
  if ("some" in condition) {
    return ["some", condition.some];
  }
  return "every" in condition ? ["every", condition.every] : ["none", condition.none];
}

/** Only what checks a condition against the model makes one. */
export interface Checked {
  readonly kind: Kind;
  readonly condition: CheckedCondition;
}

/** Only what checks each value makes `Params`: a wrong one could open records. */
export const checkedParams: unique symbol = Symbol("checkedParams");
export interface Params {
  /** By the name of the param. One that is absent or undefined has no value. */
  readonly [checkedParams]: Readonly<Record<string, Item | readonly Item[] | undefined>>;
}
