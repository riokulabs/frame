// Checks what one schema file says about the things that a record takes (RFC 40 rules 1 and 4 to 6). What the names in it
// point to is checked when the files are merged.
import { shownValue } from "../shown.ts";
import { checkValueAt, type Setting, wholeNumber } from "./field-types.ts";
import type { FileCheck } from "./file-check.ts";
import { checkId, formOf, hasForm, idFormOf } from "./names.ts";
import { type Entry, objectsIn } from "./transitions.ts";

export const mostTakes = 5;
const minutesOfAYear = 525_600;

const nameOfField: Setting = {
  allowed: `the name of a field: ${formOf("field")}`,
  isAllowed: (value) => hasForm("field", value),
};
const settings: Readonly<Record<string, Setting>> = {
  thing: nameOfField,
  during: nameOfField,
  after: wholeNumber(1, minutesOfAYear),
  of: nameOfField,
  amount: nameOfField,
  value: nameOfField,
};
const wordsOf = (keys: readonly string[]) => Object.fromEntries(keys.map((key) => [key, settings[key]?.allowed ?? ""]));
const keys = {
  needed: { id: idFormOf("tak"), ...wordsOf(["thing"]) },
  optional: wordsOf(["during", "after", "of", "amount", "value"]),
};

export function checkTakes(file: FileCheck, takes: readonly unknown[]): void {
  const entries = takes.map((value, index): Entry => ({ place: ["takes", index], value }));
  for (const { place, value } of objectsIn(
    file,
    entries,
    'entry of "takes". That is an object with "id" and "thing"',
  )) {
    for (const key of file.keysOf(place, value, keys)) {
      const setting = settings[key];
      if (setting === undefined) {
        checkId(file, [...place, "id"], "tak", value.id);
      } else {
        checkValueAt(file, [...place, key], value[key], setting);
      }
    }
    const refuse = (key: string, reason: string, fix: string) => {
      if (Object.hasOwn(value, key) && !file.isClosed([...place, key])) {
        const message = `${shownValue(value[key])} cannot stand here: ${reason}`;
        file.refuse("schema.invalid_value", [[...place, key]], message, fix);
      }
    };
    if (!Object.hasOwn(value, "during")) {
      refuse("after", 'without "during" there is no end after which it could count.', 'add "during", or take it out.');
    }
    if (!Object.hasOwn(value, "of")) {
      refuse("amount", 'without "of" there is only one to take.', 'add "of", or take it out.');
    } else {
      refuse("value", 'an entry has "of" or "value", and not both.', "take one of them out.");
    }
  }
}
