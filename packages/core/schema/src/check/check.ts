// The door of this folder: checks what stands in one schema file, and in a model from a file (RFC 13 rules 14 to 29 and 74 to 76).
import { checkAddition } from "./addition.ts";
import { checkCollection } from "./collection.ts";
import type { FileCheck } from "./file-check.ts";

export { fieldTypes, option } from "./field-types.ts";
export { FileCheck } from "./file-check.ts";
export type { HiddenField } from "./hidden-fields.ts";
export { type CheckOutcome, checkModel } from "./model.ts";
export { isFieldOfFramework } from "./names.ts";

/** A file with `extends` describes no collection of its own (RFC 49 rule 1). */
export const checkSchemaFile = (file: FileCheck, content: Readonly<Record<string, unknown>>): void =>
  Object.hasOwn(content, "extends") ? checkAddition(file, content) : checkCollection(file, content);
