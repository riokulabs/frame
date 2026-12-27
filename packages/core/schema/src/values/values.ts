// Whether a value has the form of its field (RFC 14 rules 45 to 47 and 62). Whether it may be absent, null or empty is
// asked before.
import { checkDate, checkDatetime, checkTime } from "./moments.ts";
import { checkBigint, checkDecimal, checkFloat, checkInteger } from "./numbers.ts";
import { checkParts, isParted } from "./parts.ts";
import type { PartedType, ValueShape, ValueType } from "./shape.ts";
import { checkString, checkText } from "./texts.ts";

export { momentIn } from "./moments.ts";
export type { ValueShape } from "./shape.ts";

/** Version 7 stands at the start of the third group, the variant at the start of the fourth. */
const id = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** What is expected, when the value does not have this form. */
type Check = (value: unknown, shape: ValueShape) => string | undefined;

const checks: Readonly<Record<Exclude<ValueType, PartedType>, Check>> = {
  string: (value, shape) => checkString(value, needed(shape, "max")),
  text: checkText,
  integer: (value, { min, max }) => checkInteger(value, min, max),
  float: checkFloat,
  bigint: checkBigint,
  decimal: (value, shape) => checkDecimal(value, needed(shape, "precision"), needed(shape, "scale")),
  boolean: (value) => (typeof value === "boolean" ? undefined : "true or false"),
  enum: (value, shape) =>
    needed(shape, "options").some((option) => option === value) ? undefined : "one of the options",
  date: checkDate,
  time: checkTime,
  datetime: checkDatetime,
  id: (value) =>
    typeof value === "string" && id.test(value)
      ? undefined
      : "an ID of version 7: 8, 4, 4, 4 and 12 digits from 0 to f in small letters, with hyphens between",
};

/** The model always has these settings, so one that is absent is a mistake of the caller and not of the value. */
function needed<S extends "max" | "precision" | "scale" | "options">(
  shape: ValueShape,
  setting: S,
): NonNullable<ValueShape[S]> {
  const value = shape[setting];
  if (value === undefined) {
    throw new TypeError(`The type ${shape.type} needs the setting ${setting}.`);
  }
  return value;
}

/** `value` is a copy. A fault says what is expected and never shows the value. */
export function checkValue(
  shape: ValueShape,
  value: unknown,
): { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly faults: readonly string[] } {
  if (isParted(shape.type)) {
    const outcome = checkParts(shape.type, value);
    return "copy" in outcome ? { ok: true, value: outcome.copy } : { ok: false, faults: outcome.faults };
  }
  const fault = checks[shape.type](value, shape);
  return fault === undefined ? { ok: true, value } : { ok: false, faults: [fault] };
}
