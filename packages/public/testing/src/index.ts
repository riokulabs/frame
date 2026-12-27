// Checks a provider against the promises of a capability, and helpers for tests.
export {
  ActionError,
  type CallOptions,
  fake,
  type LoggedEntry,
  type SignedOptions,
  type TestApp,
  type TestAppOptions,
  type TestCaller,
  type TestClient,
  type TestMember,
  type TestSetup,
  type TestSetups,
  type TestWorkspace,
  testApp,
  type UnfinishedJob,
} from "./app/app.ts";
export { checkConformance } from "./conformance/conformance.ts";
export { defineSamples, type Sample } from "./inputs/inputs.ts";
export { checkLeaks } from "./leaks/leaks.ts";
export type { CapabilityReport, ContractCode, ContractProblem, Problem, Result } from "./report.ts";
export { showTestReport, type TestCode, type TestProblem, type TestReport } from "./run-report/run-report.ts";
