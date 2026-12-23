// Reads one schema file and checks what stands in it (RFC 13 rules 8 to 29).
import { constants } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type Json, type JsonPlace, readJson } from "@unpublished/contracts";
import { checkCollection, FileCheck } from "../check/check.ts";
import type { SchemaCode, SchemaProblem } from "../problem.ts";
import { placeText, shownPath, shownValue } from "../shown.ts";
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
    if (json.mistake !== undefined) {
      const { line, what } = json.mistake;
      const message =
        what === "comment" ? `Line ${line} has a comment. JSON has none.` : `Line ${line} has a comma too many.`;
      return failed(report("schema.invalid_json", message, "take it out."));
    }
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
  const content = value as Record<string, unknown>;
  const check = new FileCheck(file, { value: content, places, repeated });
  const problem = check.repeated(["format"]) ?? checkFormat(content, report);
  if (problem !== undefined) {
    return failed(problem);
  }
  checkCollection(check, content);
  const problems = check.finish();
  return problems.length === 0 ? { ok: true, content: value as Json } : { ok: false, problems };
}
