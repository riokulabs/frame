// The records that a page has, so that it hears when one of them is gone (RFC 68 rules 33 to 35). Very many pages can have a
// thousand each, so an ID takes 16 bytes here and not the hundred of a text, and a change of one record reads no others.
import { mostRemembered } from "@unpublished/data";

const size = 16;
const bytesOf = (ids: readonly string[]) => Buffer.from(ids.join("").replaceAll("-", ""), "hex");
const idAt = (hex: string, at: number) =>
  `${hex.slice(at, at + 8)}-${hex.slice(at + 8, at + 12)}-${hex.slice(at + 12, at + 16)}-${hex.slice(at + 16, at + 20)}-${hex.slice(at + 20, at + 32)}`;

export class Remembered {
  #ids: Buffer;
  /** There were more than it takes. The next stream finds that out at its beginning, and then says that it tells of none. */
  isFull = false;

  constructor(ids: readonly string[]) {
    this.#ids = bytesOf(ids.toSorted());
  }

  /** Those of the beginning in one order, so that pages with the same list ask the same question. */
  get all(): readonly string[] {
    const hex = this.#ids.toString("hex");
    return Array.from({ length: hex.length / (2 * size) }, (_, at) => idAt(hex, at * 2 * size));
  }

  add(ids: readonly string[]): void {
    const more = ids.filter((id) => !this.#has(id));
    this.isFull ||= this.#ids.length / size + more.length > mostRemembered;
    if (!this.isFull && more.length > 0) {
      this.#ids = Buffer.concat([this.#ids, bytesOf(more)]);
    }
  }

  /** Only these are left. Gives the others. */
  keepOnly(ids: readonly string[]): readonly string[] {
    const kept = new Set(ids);
    const { all } = this;
    const lost = all.filter((id) => !kept.has(id));
    if (lost.length > 0) {
      this.#ids = bytesOf(all.filter((id) => kept.has(id)));
    }
    return lost;
  }

  #has(id: string): boolean {
    const bytes = bytesOf([id]);
    // The same bytes can also stand across two others.
    let at = this.#ids.indexOf(bytes);
    while (at !== -1 && at % size !== 0) {
      at = this.#ids.indexOf(bytes, at + 1);
    }
    return at !== -1;
  }
}
