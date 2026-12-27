// The condition format, its limits and evaluation in memory.
export {
  type Amount,
  askedOfRelated,
  type Checked,
  type CheckedCondition,
  type Condition,
  checkedParams,
  type ExactOperator,
  type FoldedOperator,
  type Item,
  type Kind,
  type Operator,
  type Param,
  type Params,
  type Part,
  type Quantifier,
  type Related,
  type Way,
} from "./condition.ts";
export { fold, foldNumber } from "./fold/fold.ts";
export { holds, type Loaded } from "./holds.ts";
export { loadedPart, needsOf, type Opposite, type Plain, plainOf } from "./plain.ts";
