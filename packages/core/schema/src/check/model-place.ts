// How a place in a model is written (RFC 13 rule 76 and "Errors").
import { type JsonPlace, safeText } from "@unpublished/contracts";

const known: readonly unknown[] = [
  ...["format", "hash", "collections", "core", "owner", "id", "name", "plural", "scope", "mode", "extendable", "title"],
  ...["hiddenFields", "fields", "indexes", "pointedAtBy", "collection", "field", "system"],
  ...["type", "required", "personal", "default", "unique", "min", "max", "precision", "scale", "options"],
  ...["target", "many", "global", "onDelete", "initial", "states", "transitions", "category", "effects"],
  ...["takes", "thing", "during", "after", "of", "amount", "value"],
  ...["action", "from", "to", "require", "event", "kinds", "maxSize", "sizes", "public", "width", "height"],
];

/** Such as collections[2].fields[0].max. Any key that no model has stands in brackets. */
export const modelPlace = (place: JsonPlace): string =>
  place
    .map((part) => {
      if (typeof part === "number") {
        return `[${part}]`;
      }
      return known.includes(part) ? `.${part}` : `[${JSON.stringify(safeText(part))}]`;
    })
    .join("")
    .replace(/^\./, "");
