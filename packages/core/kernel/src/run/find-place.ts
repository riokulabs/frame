// Finds the file that a place in an error names, so that a report shows no text of a customer as one (RFC 11 rule 42).
import { readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { shownPath } from "../shown.ts";

const lineBreak = /\r\n|[\n\r\u2028\u2029]/;

/** Without what stands behind a `?` or `#` in an address. Throws for one that names no file. */
const pathOf = (address: string) => (address.startsWith("file:") ? fileURLToPath(new URL(address)) : address);

/** A folder that is gone does not keep the others from being looked at. */
function isBelow(file: string, folder: string): boolean {
  try {
    return file.startsWith(realpathSync(folder) + sep);
  } catch {
    return false;
  }
}

function hasPosition(file: string, line: number, column: number): boolean {
  const text = readFileSync(file, "utf8").split(lineBreak)[line - 1];
  return text !== undefined && column >= 1 && column <= text.length;
}

/**
 * `place` is an address or a path with a line and a column. Gives the path that was found with the two numbers, or
 * undefined if it is no such place in a file below one of `folders`.
 */
export function findPlace(place: string, folders: readonly string[]): string | undefined {
  const [, address = "", ...numbers] = /^(.+):(\d+):(\d+)$/.exec(place) ?? [];
  const [line = 0, column = 0] = numbers.map(Number);
  try {
    const path = pathOf(address);
    if (!isAbsolute(path)) {
      return undefined;
    }
    const file = realpathSync(path);
    const isFound =
      folders.some((folder) => isBelow(file, folder)) && statSync(file).isFile() && hasPosition(file, line, column);
    return isFound ? `${shownPath(file)}:${line}:${column}` : undefined;
  } catch {
    return undefined; // It cannot be found out.
  }
}
