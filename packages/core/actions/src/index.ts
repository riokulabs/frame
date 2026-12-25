// The action pipeline, hooks, states, holds and dry runs.
// For the definition of a job: its name, input and role have the same form as those of an action.
export {
  type Author,
  allowedFor,
  checkFields,
  checkRole,
  definitionPlace,
  entriesOf,
  type Form,
  inside,
  makeCatalog,
  markOf,
  Report,
  readFields,
  readObject,
  recordFields,
  toProblems,
  withoutSecret,
} from "./catalog/catalog.ts";
export { inputChecker } from "./input/input.ts";
export { isPlain } from "./plain-object.ts";
export {
  type ActionAnswer,
  type ActionFailure,
  type ActionReport,
  type ActionRequest,
  type Beforehand,
  byName,
  CallerLeft,
  CallFailed,
  checkHooks,
  type HookProblem,
  makeRunner,
  type PluginRun,
  type ReplacedToken,
  type RestingHook,
  type RouteFunction,
  type Runner,
  type RunnerOptions,
  type TokenActions,
  type TokenChange,
} from "./run/run.ts";
