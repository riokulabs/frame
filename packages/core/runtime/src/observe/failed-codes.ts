// How the log names the failure of a request, and whose fault it is.
import { fixOf, RefusedByCode } from "@unpublished/contracts";
import type { DatabaseError } from "@unpublished/database";
import type { LogEvent } from "./events.ts";

/** An object, so that the compiler names each code that is missing here. */
const ofDatabase: Record<DatabaseError["code"], true> = {
  "database.busy": true,
  "database.conflict": true,
  "database.failed": true,
  "database.outcome_unknown": true,
  "database.reference": true,
  "database.too_slow": true,
  "database.unavailable": true,
  "database.unique": true,
  "database.unsupported_server": true,
  "workspace.missing": true,
};
/** What the database says of itself, and never of a value or an address. */
export const isDatabaseCode = (code: unknown): code is DatabaseError["code"] =>
  typeof code === "string" && Object.hasOwn(ofDatabase, code);

/** Their message says all, so there is no sentence for them in `fixOf`, which has all others that a caller can get. */
const withoutSentence = ["access.restricted", "action.forbidden", "action.refused", "allocation.taken"];
const ours: ReadonlySet<string> = new Set([
  ...["action.failed", "action.hook_failed", "action.undeclared", "action.too_deep", "action.too_slow"],
  ...["system.busy", "system.unexpected", "system.outcome_unknown", "workspace.unavailable"],
  ...Object.keys(ofDatabase),
]);

/** Whether the app or whoever runs it is to blame for a failure with this code, and not the caller. */
export const isOurFault = (code: string): boolean => failedEvent(code).level === "error";

/**
 * What a trace says of an error that code has thrown: nothing for a refusal, a code that everybody knows, or `error`. An error of
 * the app can have any text as its code.
 */
export function faultCodeIn(error: unknown): string | undefined {
  if (error instanceof RefusedByCode) {
    return undefined;
  }
  const code: unknown = error instanceof Error ? Object.getOwnPropertyDescriptor(error, "code")?.value : undefined;
  const { name, level } = failedEvent(typeof code === "string" ? code : "");
  return name === "code.unknown" ? "error" : level === "error" ? name : undefined;
}

/** A plugin can give any text as a code, so one that nobody knows is not shown. */
export function failedEvent(code: string): { readonly name: string; readonly level: LogEvent["level"] } {
  const isKnown = ours.has(code) || withoutSentence.includes(code) || fixOf(code) !== undefined;
  return isKnown ? { name: code, level: ours.has(code) ? "error" : "info" } : { name: "code.unknown", level: "error" };
}
