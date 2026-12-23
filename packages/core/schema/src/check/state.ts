// Checks the state fields of a collection.

import type { FieldEntry, Mode } from "./field.ts";
import type { FileCheck } from "./file-check.ts";

/** Gets all of them at once, because no two transitions of a collection may have the same action (RFC 13 rule 27). */
export function checkStates(_file: FileCheck, _fields: readonly FieldEntry[], _mode: Mode): void {
  // Nothing is checked here yet.
}
