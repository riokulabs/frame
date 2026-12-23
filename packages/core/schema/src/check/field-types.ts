// Which settings each type of a field has, with the values of S-020 (RFC 13 rules 14, 17 and 22). Those of a state field
// are in state.ts.
import { formOf, hasForm } from "./names.ts";

export interface Setting {
  /** The values that it may have, in words. */
  readonly allowed: string;
  readonly isAllowed: (value: unknown) => boolean;
}
type Settings = Readonly<Record<string, Setting>>;

export interface FieldType {
  readonly needed: Settings;
  readonly optional: Settings;
}

const mostDigits = 38;
const longestOption = 64;

const flag: Setting = { allowed: "true or false", isAllowed: (value) => typeof value === "boolean" };
const wholeNumber = (from: number, to: number): Setting => ({
  allowed: `a whole number from ${from} to ${to}`,
  isAllowed: (value) => Number.isInteger(value) && Number(value) >= from && Number(value) <= to,
});
const safeNumber = wholeNumber(Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);

const onDelete = ["restrict", "unlink", "cascade"];

/** One entry of `options`. */
export const option: Setting = {
  allowed:
    `a text of 1 to ${longestOption} characters, without a zero character or half a character, ` +
    "and with each accented letter as one character (NFC)",
  isAllowed: (value) =>
    typeof value === "string" &&
    value !== "" &&
    [...value].length <= longestOption &&
    !value.includes("\0") &&
    value.isWellFormed() &&
    value === value.normalize("NFC"),
};

// Only its form: a target may be a collection of the core, and whether there is one is seen when the files are merged.
const target: Setting = {
  allowed: `the name of a collection: ${formOf("collection")}. The key of a plugin or "core" and a dot may stand before it`,
  isAllowed: (value) => typeof value === "string" && hasForm("collection", value.replace(/^[a-z][a-z0-9-]*\./, "")),
};

const personal = { personal: flag };
// Whether a default is a value of the field is checked in default.ts, when all other settings are right.
const common = { ...personal, required: flag, default: { allowed: "a value of this field", isAllowed: () => true } };
const plain: FieldType = { needed: {}, optional: common };
const unique = { unique: flag };
const withUnique: FieldType = { needed: {}, optional: { ...common, ...unique } };

export const fieldTypes: ReadonlyMap<unknown, FieldType> = new Map<unknown, FieldType>([
  ["string", { needed: {}, optional: { ...common, ...unique, max: wholeNumber(1, 512) } }],
  ["text", plain],
  ["integer", { needed: {}, optional: { ...common, ...unique, min: safeNumber, max: safeNumber } }],
  [
    "decimal",
    {
      needed: { precision: wholeNumber(1, mostDigits), scale: wholeNumber(0, mostDigits) },
      optional: { ...common, ...unique },
    },
  ],
  ["bigint", withUnique],
  ["float", plain],
  ["number", { needed: {}, optional: { ...personal, ...unique } }],
  ["boolean", plain],
  ["date", withUnique],
  ["time", withUnique],
  ["datetime", withUnique],
  ["zonedDatetime", plain],
  ["period", plain],
  ["money", plain],
  [
    "enum",
    {
      needed: {
        options: {
          allowed: "a list of at least one option",
          isAllowed: (value) => Array.isArray(value) && value.length > 0,
        },
      },
      optional: { ...common, ...unique },
    },
  ],
  [
    "relation",
    {
      needed: { target },
      optional: {
        ...personal,
        required: flag,
        ...unique,
        onDelete: {
          allowed: onDelete.map((word) => `"${word}"`).join(", "),
          isAllowed: (value) => onDelete.includes(value as string),
        },
      },
    },
  ],
]);

/** Types that are planned, but that a file cannot describe yet. */
export const laterTypes: readonly unknown[] = ["json", "richText", "component", "blocks", "file", "secret"];

/** Settings that are planned, by the type that will have them. */
export const laterSettings: ReadonlyMap<unknown, readonly string[]> = new Map([["relation", ["many"]]]);
