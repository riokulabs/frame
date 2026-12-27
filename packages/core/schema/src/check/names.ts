// Which names and IDs a schema file may give (RFC 13 rules 18 and 21, and the limits of S-020).
import { isUsedByJavaScript, type JsonPlace } from "@unpublished/contracts";
import { shownValue } from "../shown.ts";
import type { FileCheck } from "./file-check.ts";

const actionsOfModel = ["create", "read", "update", "delete", "restore"];
/** Code takes the step `issue` with `data.invoice.issue(id)`, so a step cannot have the name of what is there already. */
const methodsInCode = ["get", "find", "each", "findOne", "exists", "count", "sum", "history", "add", "then"];

const longestName = 40;
const longestId = 64;

const ofCollections = /^(?:sys|core|sys_.*)$/s;
const ofFields = [
  ...["id", "version", "createdAt", "createdBy", "updatedAt", "updatedBy"],
  ...["workspace", "workspaceId", "editVersion", "expectedEditVersion", "restricted", "moreHidden"],
];

/** Every collection has these fields, or an answer uses the name. */
export const isFieldOfFramework = (name: string): boolean => ofFields.includes(name);

const words = { form: /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/, text: "small letters, digits and single underscores" };
const oneWord = { form: /^[a-z][a-zA-Z0-9]*$/, text: "letters and digits" };

const kinds = {
  collection: { ...words, isTaken: (name: string) => ofCollections.test(name) },
  plural: { ...words, isTaken: (name: string) => ofCollections.test(name) },
  field: { ...oneWord, isTaken: isFieldOfFramework },
  state: { ...oneWord, isTaken: () => false },
  action: {
    ...oneWord,
    isTaken: (name: string) => [...actionsOfModel, ...methodsInCode].includes(name),
  },
  event: { ...oneWord, isTaken: (name: string) => ["created", "updated", "deleted", "restored"].includes(name) },
};
export type NameKind = keyof typeof kinds;

export const formOf = (kind: NameKind): string =>
  `a text of at most ${longestName} characters that begins with a small letter and goes on with ${kinds[kind].text}`;

/** Only its form: whether something has this name is another question. */
export const hasForm = (kind: NameKind, value: unknown): value is string =>
  typeof value === "string" && value.length <= longestName && kinds[kind].form.test(value);

/** `app` has this form too. */
export const isKey = (value: string): boolean => /^[a-z][a-z0-9-]*$/.test(value);

/** The key of a plugin before the first dot, and the name behind it. Only a collection can have a key. */
function partsOf(kind: NameKind, name: string): { key?: string; own: string } {
  const dot = kind === "collection" ? name.indexOf(".") : -1;
  return dot === -1 ? { own: name } : { key: name.slice(0, dot), own: name.slice(dot + 1) };
}

/** Checks a name that this file gives to something. */
export function checkName(file: FileCheck, place: JsonPlace, kind: NameKind, value: unknown): void {
  const { key, own } = typeof value === "string" ? partsOf(kind, value) : { own: undefined };
  const isOfFramework = key === "sys" || key === "core" || (own !== undefined && kinds[kind].isTaken(own));
  if (isOfFramework || (own !== undefined && isUsedByJavaScript(own))) {
    const message = `${shownValue(value)} is a name that ${isOfFramework ? "the framework" : "JavaScript"} uses itself.`;
    file.refuse("schema.reserved_name", [place], message, "choose another name.");
  } else if (!hasForm(kind, own) || (key !== undefined && !isKey(key))) {
    const before = kind === "collection" ? ". In a plugin, its key and a dot stand before it" : "";
    const message = `${shownValue(value)} cannot be a name here. It has to be ${formOf(kind)}${before}.`;
    file.refuse("schema.invalid_value", [place], message, "write such a name.");
  }
}

type IdPrefix = "col" | "fld" | "st" | "tak";

export const idFormOf = (prefix: IdPrefix): string =>
  `"${prefix}_" and then small letters, digits and underscores, with at most ${longestId} characters in all`;

export const isId = (prefix: IdPrefix, value: unknown): boolean =>
  typeof value === "string" &&
  value.length <= longestId &&
  /^[a-z]+_[a-z0-9_]+$/.test(value) &&
  value.startsWith(`${prefix}_`);

export function checkId(file: FileCheck, place: JsonPlace, prefix: IdPrefix, value: unknown): void {
  if (!isId(prefix, value)) {
    const message = `${shownValue(value)} cannot be an ID here. It has to be ${idFormOf(prefix)}.`;
    file.refuse("schema.invalid_value", [place], message, "write such an ID.");
  }
}
