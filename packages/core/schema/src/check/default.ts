// Checks the default of a field (RFC 13 rule 23).
import type { JsonPlace } from "@unpublished/contracts";
import { shownValue } from "../shown.ts";
import { checkValue, type ValueShape } from "../values/values.ts";
import type { FileCheck } from "./file-check.ts";

const longestString = 512; // characters, for a string without a "max"

/** `place` is that of the field. Its type and all its settings are right already. */
export function checkDefault(file: FileCheck, place: JsonPlace, field: Readonly<Record<string, unknown>>): void {
  const limits = field.type === "string" ? { max: longestString } : {};
  const outcome = checkValue({ ...limits, ...field } as unknown as ValueShape, field.default);
  const faults = outcome.ok ? [] : [...outcome.faults];
  if (field.required === true && field.default === "" && outcome.ok) {
    faults.push("a text that is not empty, because the field is required");
  }
  if (faults.length > 0) {
    const message = `${shownValue(field.default)} is no value of this field. Expected: ${faults.join("; ")}.`;
    file.refuse("schema.invalid_value", [[...place, "default"]], message, "write such a value, or take it out.");
  }
}
