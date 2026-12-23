// Wires the core packages together for each role.
export {
  type AppModel,
  type AppProblem,
  type Prepared,
  type PreparedApp,
  prepareApp,
  readModel,
  type Step,
} from "./prepare/prepare.ts";
export { runApp } from "./run/run.ts";
