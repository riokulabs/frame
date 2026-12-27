// Which settings each type of a field has, with the values of S-020 (RFC 13 rules 14, 17, 22 and 79 to 82). Those of a state field
// are in state.ts.
import type { JsonPlace } from "@unpublished/contracts";
import { listOf, shownValue } from "../shown.ts";
import type { FileCheck } from "./file-check.ts";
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
export const wholeNumber = (from: number, to: number): Setting => ({
  allowed: `a whole number from ${from} to ${to}`,
  isAllowed: (value) => Number.isInteger(value) && Number(value) >= from && Number(value) <= to,
});
const safeNumber = wholeNumber(Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);

const onDelete = ["restrict", "unlink", "cascade"];

/** Those of which sizes can be made (rule 83). */
export const pictureKinds: readonly string[] = ["jpg", "png", "gif", "webp", "avif"];
const fileKinds: readonly unknown[] = [
  ...pictureKinds,
  ...["svg", "pdf", "txt", "csv", "html", "docx", "xlsx", "pptx", "odt", "ods", "zip", "mp3", "mp4", "eml"],
];
const mostMegabytes = 5000;
const mostSizes = 20;

/** One entry of `kinds`. */
export const fileKind: Setting = {
  allowed: `one of these: ${listOf(fileKinds)}`,
  isAllowed: (value) => fileKinds.includes(value),
};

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
export const target: Setting = {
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
        many: flag,
        inverse: { allowed: formOf("field"), isAllowed: (value) => hasForm("field", value) },
        onDelete: {
          allowed: onDelete.map((word) => `"${word}"`).join(", "),
          isAllowed: (value) => onDelete.includes(value as string),
        },
      },
    },
  ],
  [
    "file",
    {
      needed: {
        kinds: {
          allowed: `a list with at least one of these: ${listOf(fileKinds)}`,
          isAllowed: (value) => Array.isArray(value) && value.length > 0,
        },
      },
      optional: {
        ...personal,
        required: flag,
        many: flag,
        maxSize: wholeNumber(1, mostMegabytes),
        sizes: {
          allowed: `a list of 1 to ${mostSizes} sizes, each with "name", "width" and "height"`,
          isAllowed: (value) => Array.isArray(value) && value.length > 0 && value.length <= mostSizes,
        },
        public: flag,
      },
    },
  ],
]);

/** Whether this value may stand there. */
export function checkValueAt(
  file: FileCheck,
  place: JsonPlace,
  value: unknown,
  { allowed, isAllowed }: Setting,
): boolean {
  if (isAllowed(value)) {
    return true;
  }
  const message = `${shownValue(value)} cannot stand here. It has to be ${allowed}.`;
  file.refuse("schema.invalid_value", [place], message, "write such a value.");
  return false;
}

/** Whether each entry of this list may stand there, and none twice. */
export function checkEntriesAt(file: FileCheck, place: JsonPlace, list: unknown, setting: Setting): boolean {
  const entries = (list as unknown[]).map((value, index) => ({ place: [...place, index], value }));
  file.refuseTwice(entries);
  for (const entry of entries.filter((one) => !file.isClosed(one.place))) {
    checkValueAt(file, entry.place, entry.value, setting);
  }
  return entries.every((entry) => !file.isClosed(entry.place));
}

/** Types that are planned, but that a file cannot describe yet. Of `file`, the settings are checked already. */
export const laterTypes: readonly unknown[] = ["json", "richText", "component", "blocks", "file", "secret"];
