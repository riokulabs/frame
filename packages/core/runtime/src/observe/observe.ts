// What a running app shows to whoever runs it (RFC 30).

export { type AppEntry, type KnownToApp, makeAppLog, type OnlyForWindow } from "./app-log.ts";
export { type ErrorText, openErrorText, sayStart, writeLast, writeNow } from "./error-text.ts";
export { failedEvent, faultCodeIn, isOurFault } from "./failed-codes.ts";
export { versionOfFramework } from "./framework.ts";
export { loadTelemetry, type OpenedTelemetry, type TelemetryProblem } from "./load-telemetry.ts";
export {
  type About,
  type Log,
  type LogOptions,
  makeLog,
  makeWindowLog,
  type Output,
  type ShownError,
  type WindowLog,
} from "./log.ts";
export { type MeasureTold, makeMeasure, otherName } from "./measure.ts";
export { saidInWords } from "./said-by-errors.ts";
export { errorShower, namesInModel } from "./shown-error.ts";
