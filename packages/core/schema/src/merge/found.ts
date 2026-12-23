// A mistake that merging finds, and the order in which mistakes are reported (RFC 13 rule 55).
import type { JsonPlace } from "@unpublished/contracts";
import type { SchemaCode, SchemaProblem } from "../problem.ts";
import { placeText, shownPath } from "../shown.ts";
import type { CollectionFile } from "./collection-file.ts";

/** Without a place, the whole file is meant. */
export interface At {
  readonly file: CollectionFile;
  readonly place: JsonPlace;
}
export interface Found {
  readonly code: SchemaCode;
  /** In the order of the files and of the text. */
  readonly where: readonly [At, ...At[]];
  readonly message: string;
  readonly fix: string;
}

/** For each part of the place, which one it is in its object or list. The keys of an object stand as in the text. */
function positionOf({ file, place }: At): number[] {
  let holder: unknown = file.content;
  return place.map((part) => {
    const position = typeof part === "number" ? part : Object.keys(holder as object).indexOf(part);
    holder = (holder as Record<string | number, unknown>)[part];
    return position;
  });
}

export const compareTexts = (a: string, b: string) => Number(a > b) - Number(a < b);

/** What holds the other stands before it. */
function comparePositions(a: readonly number[], b: readonly number[]): number {
  const index = a.findIndex((position, at) => position !== b[at]);
  return index === -1 ? a.length - b.length : (a[index] ?? 0) - (b[index] ?? -1);
}

export function problemsFrom(found: readonly Found[]): SchemaProblem[] {
  return found
    .map((one) => ({ ...one, path: one.where[0].file.path, position: positionOf(one.where[0]) }))
    .sort(
      (a, b) =>
        compareTexts(a.path, b.path) ||
        comparePositions(a.position, b.position) ||
        compareTexts(a.code, b.code) ||
        compareTexts(a.message, b.message),
    )
    .map(({ code, message, where, fix }) => ({ code, message, where: where.map(shownPlace), fix }));
}

const shownPlace = ({ file, place }: At) => ({
  file: shownPath(file.path),
  ...(place.length === 0 ? {} : { place: placeText(place) }),
});
