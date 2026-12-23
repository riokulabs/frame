// Finds the file that a place in an error names, so that a report shows no text of a customer as one (RFC 11 rule 42).
import { readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, sep } from "node:path";
import { fileURLToPath } from "node:url";

export interface FoundPlace {
  /** Its real path. */
  readonly file: string;
  /** The real path of the first of the folders that has it. */
  readonly folder: string;
  readonly line: number;
  readonly column: number;
}

const lineBreak = /\r\n|[\n\r\u2028\u2029]/;

/** Without what stands behind a `?` or `#` in an address. Throws for one that names no file. */
const pathOf = (address: string) => (address.startsWith("file:") ? fileURLToPath(new URL(address)) : address);

/** A folder that is gone does not keep the others from being looked at. */
function realFolder(folder: string): string[] {
  try {
    return [realpathSync(folder)];
  } catch {
    return [];
  }
}

function hasPosition(file: string, line: number, column: number): boolean {
  const text = readFileSync(file, "utf8").split(lineBreak)[line - 1];
  return text !== undefined && column >= 1 && column <= text.length;
}

/**
 * `place` is an address or a path with a line and a column. Gives what was found, or undefined if it is no such place in
 * a file below one of `folders`.
 */
export function findPlace(place: string, folders: readonly string[]): FoundPlace | undefined {
  const [, address = "", ...numbers] = /^(.+):(\d+):(\d+)$/.exec(place) ?? [];
  const [line = 0, column = 0] = numbers.map(Number);
  try {
    const path = pathOf(address);
    if (!isAbsolute(path)) {
      return undefined;
    }
    const file = realpathSync(path);
    const folder = folders.flatMap(realFolder).find((real) => file.startsWith(real + sep));
    const isFound = folder !== undefined && statSync(file).isFile() && hasPosition(file, line, column);
    return isFound ? { file, folder, line, column } : undefined;
  } catch {
    return undefined; // It cannot be found out.
  }
}
