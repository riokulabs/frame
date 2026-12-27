// What the window of a developer shows of a value that the log leaves out. It is copied first, and only the copy is written out:
// so each text in it was searched for a secret, whole and before anything is cut, and no code of the value runs.
import { inspect } from "node:util";
import { isBoxedPrimitive, isDate, isMap, isNativeError, isPromise, isProxy, isSet } from "node:util/types";
import { textOfShown } from "@unpublished/contracts";

const longestText = 200;
const mostInside = 5;
const deepest = 2;
const notShown = "[not shown]";

/** One secret in it, and nothing of the value is shown. */
export function forWindow(value: unknown, holdsSecret: (text: string) => boolean): string {
  let hasSecret = false;
  const checked = (text: string): string => {
    hasSecret ||= holdsSecret(text);
    return text;
  };
  const copy = copyOf(value, checked, 0);
  return hasSecret
    ? notShown
    : inspect(copy, { depth: deepest, breakLength: Number.POSITIVE_INFINITY, maxStringLength: longestText });
}

/** Only plain values, lists and objects without a class come out of this. */
function copyOf(value: unknown, checked: (text: string) => string, depth: number): unknown {
  if (typeof value === "string") {
    return checked(value);
  }
  if (typeof value === "function") {
    return "[function]";
  }
  if (typeof value !== "object" || value === null) {
    checked(String(value)); // A number or a symbol can be one too.
    return value;
  }
  const kind = kindOf(value);
  if (kind !== undefined) {
    return kind;
  }
  const text = textOfShown(value);
  return text === undefined ? insideOf(value, checked, depth) : copyOf(text, checked, depth);
}

function insideOf(value: object, checked: (text: string) => string, depth: number): unknown {
  if (depth === deepest) {
    return Array.isArray(value) ? "[list]" : "[object]";
  }
  const inside = (name: string) => {
    const property = Object.getOwnPropertyDescriptor(value, name);
    return property !== undefined && "value" in property ? copyOf(property.value, checked, depth + 1) : "[getter]";
  };
  if (Array.isArray(value)) {
    const more = value.length - mostInside;
    const first = Array.from({ length: Math.min(value.length, mostInside) }, (_, index) => inside(String(index)));
    return more > 0 ? [...first, `[${more} more]`] : first;
  }
  const names = isNativeError(value) ? ["message"] : Object.keys(value).slice(0, mostInside * 4);
  if (names.length === 0) {
    return "[object]"; // Such as an address, which can have a password in it.
  }
  return Object.fromEntries(names.map((name) => [checked(name), inside(name)]));
}

/** For what holds its content where only its own code finds it, or would run code to give it. */
function kindOf(value: object): string | undefined {
  if (isProxy(value)) {
    return "[proxy]";
  }
  if (isDate(value)) {
    return Date.prototype.toString.call(value);
  }
  const kinds: readonly [is: boolean, kind: string][] = [
    [isMap(value), "[Map]"],
    [isSet(value), "[Set]"],
    [isPromise(value), "[Promise]"],
    [isBoxedPrimitive(value) || ArrayBuffer.isView(value), "[wrapped value]"],
  ];
  return kinds.find(([is]) => is)?.[1];
}
