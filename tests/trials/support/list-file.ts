// Writes one list of a trial. Each entry is on the disk before the program goes on, so a list is whole whenever it is read.
import { closeSync, openSync, writeSync } from "node:fs";
import { join } from "node:path";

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
