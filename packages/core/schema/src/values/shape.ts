/** The types of values that have a form of their own (RFC 14 rule 45). */
export type ValueType =
  | ("string" | "text" | "enum" | "id")
  | ("integer" | "float" | "bigint" | "decimal" | "boolean")
  | ("date" | "time" | "datetime")
  | PartedType;
export type PartedType = "money" | "zonedDatetime" | "period";

/** The type of a field or an input, with the settings that limit its values. */
export interface ValueShape {
  readonly type: ValueType;
  readonly max?: number;
  readonly min?: number;
  readonly precision?: number;
  readonly scale?: number;
  readonly options?: readonly string[];
}
