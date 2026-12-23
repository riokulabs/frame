/** At every depth. For plain data without circles. */
export function freeze<Value>(value: Value): Value {
  if (typeof value === "object" && value !== null) {
    for (const part of Object.values(value)) {
      freeze(part);
    }
    Object.freeze(value);
  }
  return value;
}
