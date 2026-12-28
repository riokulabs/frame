// Schema files, merging them, and the resulting model.
export {
  type CheckOutcome,
  checkModel,
  fieldTypes,
  type HiddenField,
  option,
} from "./check/check.ts";
export {
  type AnyCollection,
  type ConditionFault,
  type ConditionOptions,
  type ConditionRead,
  collectionIn,
  comparedIn,
  entriesOf,
  itemsOf,
  type LinkField,
  nameIn,
  operatorsOf,
  paramsOf,
  placeIn,
  pointsToSeveral,
  readCondition,
  readStored,
  relationsOf,
  shortNameFor,
} from "./conditions/conditions.ts";
export {
  coreMember,
  fieldsWeight,
  indexWeight,
  type MergeOutcome,
  mergeSchema,
  mostFields,
  mostInIndex,
  mostWeight,
  type PluginSchema,
} from "./merge/merge.ts";
export type {
  Collection,
  CoreCollection,
  Field,
  FieldRef,
  FileKind,
  IndexPart,
  Model,
  Ref,
  State,
  SystemField,
  Take,
  Transition,
} from "./model.ts";
export { columnNames, isFieldOfFramework, roomFor, tableName } from "./names/names.ts";
export type { Place, SchemaCode, SchemaProblem } from "./problem.ts";
export { readSchema } from "./read/read.ts";
export { listOf } from "./shown.ts";
export { typesOf, typesOfMigration } from "./types-of.ts";
export { checkValue, momentIn, type ValueShape } from "./values/values.ts";
export { frozen, hashOf, plainForm, type ReadOutcome, type SchemaSource, type SchemaVersion } from "./version.ts";
