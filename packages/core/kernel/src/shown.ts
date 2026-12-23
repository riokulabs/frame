// How a problem shows names, places and paths from outside (RFC 9 rules 17 and 45).
import { sep } from "node:path";
import { type JsonPlace, safeText } from "@unpublished/contracts";

export function quoted(name: string): string {
  const shown = safeText(name);
  return shown === name ? `"${name}"` : shown; // The safe form has its quotation marks already.
}

/** The steps into an object or a list, such as ["mail-a"]["hosts"][0]. */
export const shownSteps = (place: JsonPlace): string =>
  place.map((step) => `[${typeof step === "number" ? step : quoted(step)}]`).join("");

/** Each part for itself, because the safe form of a long path would lose its end. */
export const shownPath = (path: string): string =>
  path
    .split(sep)
    .map((part) => (part === "" ? "" : safeText(part)))
    .join(sep);
