import type { Schema } from "../../../src/describe/schemas.ts";

type Rule = (value: unknown, schema: Schema) => boolean;
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const typeOf = (value: unknown) => (value === null ? "null" : Array.isArray(value) ? "array" : typeof value);
const always = () => true;

/** What JSON Schema 2020-12 says about each keyword that is used here. A keyword without a line is a mistake. */
const rules: Readonly<Record<string, Rule>> = {
  ...{ description: always, default: always, format: always },
  type: (value, { type }) =>
    [type].flat().some((one) => (one === "integer" ? Number.isInteger(value) : one === typeOf(value))),
  enum: (value, schema) => schema.enum?.includes(value) === true,
  const: (value, schema) => value === schema.const,
  pattern: (value, { pattern = "" }) => typeof value !== "string" || new RegExp(pattern, "u").test(value),
  minLength: (value, { minLength = 0 }) => typeof value !== "string" || [...value].length >= minLength,
  maxLength: (value, { maxLength = 0 }) => typeof value !== "string" || [...value].length <= maxLength,
  minimum: (value, { minimum = 0 }) => typeof value !== "number" || value >= minimum,
  maximum: (value, { maximum = 0 }) => typeof value !== "number" || value <= maximum,
  items: (value, { items = {} }) => !Array.isArray(value) || value.every((one) => fits(items, one)),
  minItems: (value, { minItems = 0 }) => !Array.isArray(value) || value.length >= minItems,
  uniqueItems: (value) => !Array.isArray(value) || new Set(value).size === value.length,
  properties: (value, { properties = {} }) =>
    !isObject(value) ||
    Object.entries(properties).every(([name, one]) => !Object.hasOwn(value, name) || fits(one, value[name])),
  minProperties: (value, { minProperties = 0 }) => !isObject(value) || Object.keys(value).length >= minProperties,
  required: (value, { required = [] }) => !isObject(value) || required.every((name) => Object.hasOwn(value, name)),
  additionalProperties: (value, { properties = {} }) =>
    !isObject(value) || Object.keys(value).every((name) => Object.hasOwn(properties, name)),
  anyOf: (value, { anyOf = [] }) => anyOf.some((one) => fits(one, value)),
};

/** Whether the schema takes this value. */
export function fits(schema: Schema, value: unknown): boolean {
  return Object.keys(schema).every((keyword) => {
    const rule = rules[keyword];
    if (rule === undefined) {
      throw new TypeError(`There is no rule for ${keyword}.`);
    }
    return rule(value, schema);
  });
}
