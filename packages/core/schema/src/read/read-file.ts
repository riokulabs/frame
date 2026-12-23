// Reads one schema file, as far as that does not depend on what it describes (RFC 13 rules 8 to 13 and 20).
import { constants } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type Json, type JsonPlace, readJson, safeValue } from "@unpublished/contracts";
import type { SchemaCode, SchemaProblem } from "../problem.ts";
import { isTooLarge, placeText, shownPath, shownValue } from "../shown.ts";
import { unexpected, unreadable } from "./find-files.ts";

const maximumDepth = 20;
const format = 1;

export type FileRead = { ok: true; content: Json } | { ok: false; problems: SchemaProblem[] };

/** Reports in one file. Without a place, the whole file is meant. */
type Report = (code: SchemaCode, message: string, fix: string, place?: JsonPlace) => SchemaProblem;

const kindOf = (value: unknown) =>
  value === null
    ? "null"
    : Array.isArray(value)
      ? "a list"
      : typeof value === "object"
        ? "an object"
        : `a ${typeof value}`;

const repeatedKey = (place: JsonPlace, times: number, report: Report) =>
  report(
    "schema.duplicate_key",
    `${safeValue(place.at(-1))} stands ${times} times in the same object.`,
    "keep one of them.",
    place,
  );

/** The mistake after which nothing else in the file is checked. */
function checkFormat(content: Record<string, unknown>, report: Report): SchemaProblem | undefined {
  if (!Object.hasOwn(content, "format")) {
    return report("schema.missing_key", 'The file has no "format".', `add "format": ${format}.`);
  }
  if (content.format !== format) {
    const message = `The format is ${shownValue(content.format)}. This version of the framework reads the format ${format}.`;
    return report("schema.unsupported_format", message, `write ${format}, or update the framework.`, ["format"]);
  }
  if (Object.hasOwn(content, "extends")) {
    const message = "A file cannot add fields to another collection yet.";
    return report("schema.invalid_value", message, "take this file out.", ["extends"]);
  }
  return undefined;
}

const keyOf = (place: JsonPlace) => JSON.stringify(place);

/** How often each key stands in its object, for those that stand there more than once. */
function countRepeated(places: readonly JsonPlace[], repeated: readonly JsonPlace[]): Map<string, number> {
  const times = new Map(repeated.map((place) => [keyOf(place), 0]));
  for (const key of times.size === 0 ? [] : places.map(keyOf)) {
    const before = times.get(key);
    if (before !== undefined) {
      times.set(key, before + 1);
    }
  }
  return times;
}

/** Goes through the places in the order of the text. Nothing is checked inside a key that stands twice (rule 15). */
function checkPlaces(content: unknown, places: readonly JsonPlace[], times: Map<string, number>, report: Report) {
  const passed = new Map<string, number>();
  return places.flatMap((place) => {
    if (times.size > 0 && place.some((_, index) => times.has(keyOf(place.slice(0, index))))) {
      return [];
    }
    const key = keyOf(place);
    const count = times.get(key);
    if (count !== undefined) {
      // Rule 10: it is reported where it stands for the second time.
      const time = (passed.get(key) ?? 0) + 1;
      passed.set(key, time);
      return time === 2 ? [repeatedKey(place, count, report)] : [];
    }
    const value = place.reduce((holder, part) => (holder as Record<string | number, unknown>)[part], content);
    return isTooLarge(value)
      ? [report("schema.invalid_value", "This number is too large to be read.", "write a smaller one.", place)]
      : [];
  });
}

/** A file that became a link after it was found is not followed (rule 5). */
export async function readSchemaFile(folder: string, file: string): Promise<FileRead> {
  let bytes: Buffer;
  try {
    bytes = await readFile(join(folder, file), { flag: constants.O_RDONLY | constants.O_NOFOLLOW });
  } catch (error) {
    const isLink = (error as NodeJS.ErrnoException).code === "ELOOP";
    return { ok: false, problems: [isLink ? unexpected(file, "a link") : unreadable(file, error)] };
  }
  return readFileContent(file, bytes);
}

function readFileContent(file: string, bytes: Buffer): FileRead {
  const path = shownPath(file);
  const report: Report = (code, message, fix, place) => ({
    code,
    message,
    where: [{ file: path, ...(place === undefined ? {} : { place: placeText(place) }) }],
    fix,
  });
  const failed = (problem: SchemaProblem): FileRead => ({ ok: false, problems: [problem] });

  const json = readJson(bytes, maximumDepth);
  if (!json.ok) {
    const reasons = {
      encoding: "is not UTF-8",
      syntax: "is not JSON",
      depth: `opens more than ${maximumDepth} levels inside each other`,
    };
    return failed(report("schema.invalid_json", `Line ${json.line} ${reasons[json.reason]}.`, "repair that line."));
  }
  const { value, places, repeated } = json;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    const message = `The file holds ${kindOf(value)}. It has to hold an object.`;
    return failed(report("schema.invalid_value", message, 'write { "format": 1, ... }.'));
  }
  const times = countRepeated(places, repeated);
  const formatTimes = times.get(keyOf(["format"]));
  const problem =
    formatTimes === undefined
      ? checkFormat(value as Record<string, unknown>, report)
      : repeatedKey(["format"], formatTimes, report);
  if (problem !== undefined) {
    return failed(problem);
  }
  const problems = checkPlaces(value, places, times, report);
  return problems.length === 0 ? { ok: true, content: value as Json } : { ok: false, problems };
}
