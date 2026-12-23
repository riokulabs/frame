// How two values of a field are compared (RFC 21 rules 18 and 19). None of them is empty.
import type { Form } from "@unpublished/contracts";
import type { Item } from "./condition.ts";

const typeOf = (form: Form) =>
  form === "boolean" ? "boolean" : form === "integer" || form === "float" ? "number" : "string";

/** Below 0 when `a` comes first, 0 when both are the same value, and above 0 otherwise. */
export function compare(form: Form, a: Item, b: Item): number {
  const expected = typeOf(form);
  if (typeof a !== expected || typeof b !== expected) {
    throw new TypeError(`A value of the form ${form} has to be a ${expected}.`);
  }
  if (typeof a !== "string" || typeof b !== "string") {
    return Number(a) - Number(b);
  }
  if (form === "bigint" || form === "decimal") {
    return compareDigits(a, b);
  }
  return form === "datetime" ? compareTexts(withMilliseconds(a), withMilliseconds(b)) : compareTexts(a, b);
}

/** The place in `text` where `part` begins, or -1. Every character counts as itself. */
export function find(text: Item, part: Item): number {
  if (typeof text !== "string" || typeof part !== "string") {
    throw new TypeError("Only a text can be looked for, and only in a text.");
  }
  return text.indexOf(part);
}

/** With all their digits, which a number of JavaScript does not have. */
function compareDigits(a: string, b: string): number {
  const [whole, part = ""] = a.split(".");
  const [otherWhole, otherPart = ""] = b.split(".");
  const scale = Math.max(part.length, otherPart.length);
  const difference = BigInt(whole + part.padEnd(scale, "0")) - BigInt(otherWhole + otherPart.padEnd(scale, "0"));
  return difference < 0n ? -1 : Number(difference > 0n);
}

const withMilliseconds = (moment: string) => {
  const [seconds, part = ""] = moment.slice(0, -1).split(".");
  return `${seconds}.${part.padEnd(3, "0")}Z`;
};

/** By the numbers of their characters in Unicode. `<` compares halves of a character above U+FFFF. */
function compareTexts(a: string, b: string): number {
  let at = 0;
  while (at < a.length && a[at] === b[at]) {
    at += 1;
  }
  // In the second half of a character, both have the same first half, and the second halves have the right order.
  return (a.codePointAt(at) ?? -1) - (b.codePointAt(at) ?? -1);
}
