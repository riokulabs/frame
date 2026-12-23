// A mistake that merging finds, and the order in which mistakes are reported (RFC 13 rule 55).
import { type JsonPlace, safeValue } from "@unpublished/contracts";
import type { Place, SchemaCode, SchemaProblem } from "../problem.ts";
import { placeText, shownPath } from "../shown.ts";
import { configPath, manifestPath, type Source } from "./collection-file.ts";

/** Without a place, the whole file is meant. */
export interface At {
  readonly file: Source;
  readonly place: JsonPlace;
}
/** A plugin itself, and none of its files. */
interface WholePlugin {
  readonly plugin: string;
}
export interface Found {
  readonly code: SchemaCode;
  /** In the order of the files and of the text. */
  readonly where: readonly [At, ...(At | WholePlugin)[]];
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

/** The files of the app first, then those of the plugins by the names of their packages. */
export const compareFiles = (a: Source, b: Source) =>
  compareTexts(a.plugin ?? "", b.plugin ?? "") || compareTexts(a.path, b.path);

export function problemsFrom(found: readonly Found[]): SchemaProblem[] {
  return found
    .map((one) => ({ ...one, file: one.where[0].file, position: positionOf(one.where[0]) }))
    .sort(
      (a, b) =>
        compareFiles(a.file, b.file) ||
        comparePositions(a.position, b.position) ||
        compareTexts(a.code, b.code) ||
        compareTexts(a.message, b.message),
    )
    .map(({ code, message, where, fix }) => ({ code, message, where: where.map(shownPlace), fix }));
}

function shownPlace(at: At | WholePlugin): Place {
  if ("plugin" in at) {
    return { plugin: shownPath(at.plugin) };
  }
  const { file, place } = at;
  return {
    ...(file.plugin === undefined ? {} : { plugin: shownPath(file.plugin) }),
    file: shownPath(file.path),
    ...(place.length === 0 ? {} : { place: placeIn(file.path, place) }),
  };
}

function placeIn(path: string, place: JsonPlace): string {
  const [first, ...inside] = place;
  if (path === configPath) {
    return `${first}${inside.map((part) => `[${safeValue(part)}]`).join("")}`; // Such as mayHold["@example/csat"][0].
  }
  return path === manifestPath ? placeInManifest(place) : placeText(place);
}

/** Only `schema` and its entries can be meant. In a schema file, a key with this name is an unknown one. */
const placeInManifest = (place: JsonPlace) =>
  place.map((part) => (typeof part === "number" ? `[${part}]` : part)).join("");
