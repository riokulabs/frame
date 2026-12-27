// What the rest of this package may use from here (RFC 21).

export { type Includable, includableIn, type LinkField, pointsToSeveral } from "./includable.ts";
export { type ConditionFault, entriesOf, itemsOf, placeIn } from "./limits.ts";
export {
  type AnyCollection,
  collectionIn,
  comparedIn,
  keepsLongName,
  nameIn,
  operatorsOf,
  paramsOf,
  relationsOf,
  shortNameFor,
} from "./operators.ts";
export { type ConditionOptions, type ConditionRead, readCondition, readStored } from "./read-condition.ts";
