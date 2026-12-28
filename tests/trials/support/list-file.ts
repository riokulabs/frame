// Writes one list of a trial, and reads it. Each entry is written before the program goes on, so a list is whole whenever it is read.
import { closeSync, openSync, readSync, writeSync } from "node:fs";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";

export class ListFile<Entry> {
  readonly #file: number;

  constructor(folder: string, name: string) {
    this.#file = openSync(join(folder, name), "a");
  }

  add(entry: Entry): void {
    writeSync(this.#file, `${JSON.stringify(entry)}\n`);
  }

  close(): void {
    closeSync(this.#file);
  }
}

const pieceBytes = 1_048_576;

/** Reads a list piece by piece, because that of a day is larger than the memory. Each loop over it begins at the front. */
export function entriesOf<Entry>(folder: string, name: string): Iterable<Entry> {
  return {
    *[Symbol.iterator]() {
      const file = openSync(join(folder, name), "r");
      const piece = Buffer.allocUnsafe(pieceBytes);
      const decoder = new StringDecoder("utf8");
      let rest = "";
      try {
        for (let count = readSync(file, piece); count > 0; count = readSync(file, piece)) {
          const lines = (rest + decoder.write(piece.subarray(0, count))).split("\n");
          rest = lines.pop() ?? "";
          for (const line of lines) {
            yield JSON.parse(line) as Entry;
          }
        }
      } finally {
        closeSync(file);
      }
      if (rest !== "") {
        throw new Error(`${name}: the last line is not complete. Close the list before it is read.`);
      }
    },
  };
}
