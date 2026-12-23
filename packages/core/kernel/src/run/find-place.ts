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

/**
 * What it gives takes an address or a path with a line and a column, and gives what was found, or undefined if it is no
 * such place in a file below one of `folders`. It reads each file once, so take a new one for each error that is shown.
 */
export function placeFinder(folders: readonly string[]): (place: string) => FoundPlace | undefined {
  const realFolders = folders.flatMap(realFolder);
  const read = new Map<string, readonly string[]>();
  const linesOf = (file: string): readonly string[] => {
    const lines = read.get(file) ?? readFileSync(file, "utf8").split(lineBreak);
    read.set(file, lines);
    return lines;
  };
  return (place) => {
    const [, address = "", ...numbers] = /^(.+):(\d+):(\d+)$/.exec(place) ?? [];
    const [line = 0, column = 0] = numbers.map(Number);
    try {
      const path = pathOf(address);
      const file = isAbsolute(path) ? realpathSync(path) : "";
      const folder = realFolders.find((real) => file.startsWith(real + sep));
      if (folder === undefined || !statSync(file).isFile()) {
        return undefined;
      }
      const length = linesOf(file)[line - 1]?.length ?? 0;
      return column >= 1 && column <= length ? { file, folder, line, column } : undefined;
    } catch {
      return undefined; // It cannot be found out.
    }
  };
}
