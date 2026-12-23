// Compares a model with the one that its own collections give, so that nothing else can stand in it (RFC 13 rules 64 to 70).
import type { Json, JsonPlace } from "@unpublished/contracts";
import type { SchemaCode } from "../problem.ts";
import { shownValue } from "../shown.ts";

export interface Difference {
  readonly code: SchemaCode;
  readonly place: JsonPlace;
  readonly message: string;
  readonly fix: string;
}
type JsonObject = { readonly [key: string]: Json };

/** These are compared as a whole: one relation too many would otherwise be a difference in each one behind it. */
const wholeLists: readonly unknown[] = ["pointedAtBy"];

/** Each place where `given` is not what it has to be. */
export function differences(expected: Json, given: Json, place: JsonPlace = []): Difference[] {
  if (Array.isArray(expected) && Array.isArray(given) && expected.length === given.length) {
    const inside = expected.flatMap((entry, at) => differences(entry, given[at] ?? null, [...place, at]));
    return inside.length > 0 && wholeLists.includes(place.at(-1)) ? [other(expected, given, place)] : inside;
  }
  if (isJsonObject(expected) && isJsonObject(given)) {
    return inObject(expected, given, place);
  }
  return expected === given ? [] : [other(expected, given, place)];
}

const isJsonObject = (value: Json): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function inObject(expected: JsonObject, given: JsonObject, place: JsonPlace): Difference[] {
  const absent = Object.keys(expected).filter((key) => !Object.hasOwn(given, key));
  return [
    ...absent.map(
      (key): Difference => ({
        ...{ code: "schema.missing_key", place, fix: `add "${key}".` },
        message: `"${key}" is missing. It has to be ${shownValue(expected[key])}.`,
      }),
    ),
    ...Object.entries(given).flatMap(([key, value]): Difference[] => {
      const wanted = Object.hasOwn(expected, key) ? expected[key] : undefined;
      if (wanted !== undefined) {
        return differences(wanted, value, [...place, key]);
      }
      const message = `${shownValue(key)} cannot stand here: the model would not have it.`;
      return [{ code: "schema.unknown_key", place: [...place, key], message, fix: "take it out." }];
    }),
  ];
}

const other = (expected: Json, given: Json, place: JsonPlace): Difference => ({
  ...{ code: "schema.invalid_value", place, fix: "write what follows from the rest, or have the file made again." },
  message: `${shownValue(given)} does not fit the rest. It has to be ${shownValue(expected)}.`,
});
