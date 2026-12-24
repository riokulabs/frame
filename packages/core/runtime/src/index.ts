// Wires the core packages together for each role.

export { describedOf } from "./api/api.ts";
export { type About, type Log, type LogOptions, makeLog } from "./observe/observe.ts";
export { type AppReport, type OpenApp, type OpenOptions, openApp } from "./open/open.ts";
export {
  type AppDatabase,
  type AppModel,
  type AppProblem,
  addressOf,
  expandApp,
  lockChecked,
  type Prepared,
  type PreparedApp,
  type PrepareOptions,
  prepareApp,
  readModel,
  type Step,
  type TypesProblem,
} from "./prepare/prepare.ts";
export { runApp } from "./run/run.ts";
export { writeTypes } from "./write-types.ts";
