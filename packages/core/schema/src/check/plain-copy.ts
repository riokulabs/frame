// Copies a value from outside, so that nothing in it can change or run code afterwards (RFC 13 rule 74).
import type { Json, JsonPlace } from "@unpublished/contracts";

/** More than any model has, and few enough to end on a value that contains itself. */
const maximumDepth = 20;

export interface PlainCopy {
  readonly value: Json;
  /** The place of each value, in the order of the text. */
  readonly places: readonly JsonPlace[];
}

/** Gives the first place where the value is not what JSON could hold, or lies too deep. */
export function plainCopy(given: unknown): PlainCopy | { readonly refused: JsonPlace } {
  const places: JsonPlace[] = [];
  let refused: JsonPlace | undefined;
  const copy = (value: unknown, place: JsonPlace): Json => {
    places.push(place);
    if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      return value;
    }
    const entries = place.length > maximumDepth ? undefined : entriesOf(value);
    if (entries === undefined || refused !== undefined) {
      refused ??= place;
      return null;
    }
    const copied = entries.map(([key, entry]) => [key, copy(entry, [...place, key])] as const);
    return Array.isArray(value) ? copied.map(([, entry]) => entry) : Object.fromEntries(copied);
  };
  const value = copy(given, []);
  return refused === undefined ? { value, places } : { refused };
}

/** What a list or a plain object holds, without running a getter or an iterator. Nothing for any other value. */
function entriesOf(value: unknown): (readonly [string | number, unknown])[] | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const isList = Array.isArray(value);
  const prototype: unknown = Object.getPrototypeOf(value);
  if (!isList && prototype !== Object.prototype && prototype !== null) {
    return undefined;
  }
  const keys = isList ? undefined : Object.keys(value);
  const count = isList ? value.length : (keys?.length ?? 0);
  const entries: (readonly [string | number, unknown])[] = [];
  // It ends at the first gap, so that a list which only says that it is long takes no time.
  for (let at = 0; at < count; at++) {
    const key = keys?.[at] ?? at;
    const entry = Object.getOwnPropertyDescriptor(value, key);
    if (entry === undefined || !("value" in entry)) {
      return undefined;
    }
    entries.push([key, entry.value]);
  }
  return entries;
}
