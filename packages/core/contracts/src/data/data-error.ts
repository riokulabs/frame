import type { ActionFailure } from "../answer.ts";

/** What `data` can refuse, or cannot do. */
export type DataErrorCode =
  | "access.denied"
  | "access.field_denied"
  | "access.field_not_readable"
  | "access.not_held"
  | "access.restricted"
  | "access.too_many_tokens"
  | "action.undeclared"
  | "allocation.taken"
  | "data.append_only"
  | "data.conflict"
  | "data.in_use"
  | "data.locked"
  | "data.not_found"
  | "data.page_mark_invalid"
  | "data.query_too_large"
  | "data.query_too_slow"
  | "data.too_many_links"
  | "data.too_many_records"
  | "data.version_conflict"
  | "data.version_required"
  | "input.invalid"
  | "job.too_many"
  | "migration.release_too_old"
  | "migration.unknown_state"
  | "state.not_allowed"
  | "system.busy"
  | "workspace.unavailable";

/** What the framework hands over to make a `DataError`. The SDK does not export it. */
export const madeByFramework: unique symbol = Symbol("made by the framework");

/**
 * What `data` throws: `if (error instanceof DataError && error.code === "data.in_use")`. Only the framework makes one, so
 * code that catches it knows where it comes from. To refuse something yourself, call `refuse`.
 */
export class DataError extends Error {
  readonly code: DataErrorCode;
  /** The names of the fields that it is about. */
  readonly fields: readonly string[];
  /** The version that the record has now, with `data.version_conflict`. */
  readonly current: ActionFailure["current"];

  protected constructor(
    mark: typeof madeByFramework,
    code: DataErrorCode,
    message: string,
    fields: readonly string[],
    current: ActionFailure["current"],
  ) {
    if (mark !== madeByFramework) {
      throw new TypeError("Only the framework makes a DataError. To refuse something, call refuse().");
    }
    super(message);
    this.code = code;
    this.fields = fields;
    this.current = current;
  }
}
