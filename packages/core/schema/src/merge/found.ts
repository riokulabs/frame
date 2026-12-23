// A mistake that merging finds, and the order in which mistakes are reported (RFC 13 rule 55).
import type { JsonPlace } from "@unpublished/contracts";
import type { SchemaCode, SchemaProblem } from "../problem.ts";
import { placeText, shownPath } from "../shown.ts";
import type { CollectionFile } from "./collection-file.ts";

export interface Found {
  readonly file: CollectionFile;
  readonly place: JsonPlace;
  readonly code: SchemaCode;
  readonly message: string;
  readonly fix: string;
}

/** For each part of the place, which one it is in its object or list. The keys of an object stand as in the text. */
function positionOf(content: unknown, place: JsonPlace): number[] {
  let holder = content;
  return place.map((part) => {
    const position = typeof part === "number" ? part : Object.keys(holder as object).indexOf(part);
    holder = (holder as Record<string | number, unknown>)[part];
    return position;
  });
}

const comparePaths = (a: string, b: string) => Number(a > b) - Number(a < b);

/** What holds the other stands before it. */
function comparePositions(a: readonly number[], b: readonly number[]): number {
  const index = a.findIndex((position, at) => position !== b[at]);
  return index === -1 ? a.length - b.length : (a[index] ?? 0) - (b[index] ?? -1);
}

export function problemsFrom(found: readonly Found[]): SchemaProblem[] {
  return found
    .map((one) => ({ ...one, position: positionOf(one.file.content, one.place) }))
    .sort((a, b) => comparePaths(a.file.path, b.file.path) || comparePositions(a.position, b.position))
    .map(({ file, place, code, message, fix }) => {
      const where = [{ file: shownPath(file.path), place: placeText(place) }];
      return { code, message, where, fix };
    });
}
