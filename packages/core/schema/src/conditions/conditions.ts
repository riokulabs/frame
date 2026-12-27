// What the rest of this package may use from here (RFC 21).

export { type ConditionFault, entriesOf, itemsOf, placeIn } from "./limits.ts";
export {
  type AnyCollection,
  collectionIn,
  comparedIn,
  nameIn,
  operatorsOf,
  paramsOf,
} from "./operators.ts";
export { type ConditionOptions, type ConditionRead, readCondition, readStored } from "./read-condition.ts";
export {
  keepsLongName,
  type LinkField,
  pointsToSeveral,
  type Relation,
  relationsOf,
  shortNameFor,
  wayBackTo,
} from "./relations.ts";
