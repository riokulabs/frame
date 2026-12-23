// Planning a migration (RFC 18). This is what the rest of the package uses.
export {
  type Change,
  type ChangeKind,
  type ChangeRef,
  type Comparison,
  compareModels,
  type Stored,
  type UnsupportedChange,
} from "./compare.ts";
export type { Cost } from "./cost.ts";
export { readHistory } from "./history.ts";
export type { Adopted, History, Migration, MigrationCode, MigrationProblem, Outcome } from "./migration.ts";
export { type NameInUse, namesInUse, type Past, storedNames } from "./names.ts";
export { type TooLarge, tooLargeTogether } from "./sizes.ts";
