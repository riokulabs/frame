// How paths, places and values from schema files are written in a problem (RFC 13 rule 73 and "Errors").
import { type JsonPlace, safeText, safeValue } from "@unpublished/contracts";

const inFile = [
  "format",
  "id",
  "name",
  "plural",
  "scope",
  "title",
  "mode",
  "extendable",
  "extends",
  "fields",
  "indexes",
  "takes",
];
const inField = [
  ...["id", "name", "type", "required", "personal", "default", "unique", "min", "max", "precision", "scale", "options"],
  ...["target", "inverse", "many", "onDelete", "initial", "states", "transitions"],
  ...["kinds", "maxSize", "sizes", "public"],
];
/** The keys that the format knows, by the object that holds them. */
const known: Record<string, readonly string[]> = {
  "": inFile,
  "fields[]": inField,
  "fields[].sizes[]": ["name", "width", "height"],
  "fields[].states[]": ["id", "name", "category", "effects"],
  "fields[].transitions[]": ["action", "from", "to", "require", "event"],
  "takes[]": ["id", "thing", "during", "after", "of", "amount", "value"],
};

/** Each part for itself, because the safe form of a long path would lose its end. */
export const shownPath = (path: string) => path.split("/").map(safeText).join("/");

/** JSON has numbers such as 1e999, which JavaScript turns into infinity (rule 20). */
export const isTooLarge = (value: unknown) => typeof value === "number" && !Number.isFinite(value);

export const shownValue = (value: unknown) => (isTooLarge(value) ? "a number that is too large" : safeValue(value));

const longestList = 20;

/** The values with commas between them. A long list is cut. */
export function listOf(values: readonly unknown[]): string {
  const more = values.length - longestList;
  return `${values.slice(0, longestList).map(shownValue).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}

/** Such as fields[7].states[0].name. A key that the format does not know there stands in brackets. */
export function placeText(place: JsonPlace): string {
  let text = "";
  let holder = "";
  for (const part of place) {
    if (typeof part === "number") {
      text += `[${part}]`;
      holder += "[]";
    } else {
      const isKnown = known[holder]?.includes(part) === true;
      text += isKnown ? `${text === "" ? "" : "."}${part}` : `[${safeValue(part)}]`;
      holder += isKnown ? `${holder === "" ? "" : "."}${part}` : "?";
    }
  }
  return text;
}
