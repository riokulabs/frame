// The text of a JSON file: its characters, its lines, and the two mistakes that beginners make (RFC 9 rules 3 and 4).

// Node.js has it, but the types of this package know only the language itself.
declare class TextDecoder {
  constructor(encoding: "utf-8", options: { fatal: true; ignoreBOM: true });
  decode(bytes: Uint8Array, options?: { stream: true }): string;
}

/** Both count from 1, in Unicode characters. */
export interface TextPlace {
  line: number;
  column: number;
}
/** Where a comment starts, or a comma stands that is too many. */
export type JsonMistake = TextPlace & { what: "comment" | "comma" };

/** Line and column count from 1, in Unicode characters. They are of the first character that cannot be, or that opens too much. */
export interface NotRead {
  ok: false;
  reason: "encoding" | "syntax" | "depth";
  line: number;
  column: number;
  /** What is wrong, if it is one of the two mistakes that beginners make. Its place can be before the other one. */
  mistake?: JsonMistake;
}

export function placeOf(text: string, at: number): TextPlace {
  const lines = text.slice(0, at).split(/\r\n|\r|\n/);
  return { line: lines.length, column: [...(lines.at(-1) ?? "")].length + 1 };
}

/** As `placeOf` for each of them, but in one pass. No place is between the two characters that end a line. */
export function placesOf(text: string, ascending: readonly number[]): TextPlace[] {
  let [before, line, column] = [0, 1, 1];
  return ascending.map((at) => {
    const from = placeOf(text.slice(before, at), at - before);
    column = from.line === 1 ? column + from.column - 1 : from.column;
    line += from.line - 1;
    before = at;
    return { line, column };
  });
}

export const decode = (bytes: Uint8Array, options?: { stream: true }) =>
  new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes, options).replace(/^\ufeff/, "");

/** The text before the first character that is not UTF-8. */
export function goodStart(bytes: Uint8Array): string {
  let text = "";
  let [good, bad] = [0, bytes.length];
  // As a stream, a start that ends within a character passes. So all starts pass up to the first wrong byte.
  while (bad - good > 1) {
    const middle = Math.floor((good + bad) / 2);
    try {
      text = decode(bytes.subarray(0, middle), { stream: true });
      good = middle;
    } catch {
      bad = middle;
    }
  }
  return text;
}

/** `at` is a place between two values or names, where something else was expected. `end` closes what is open there. */
export function mistakeAt(text: string, at: number, end: string): JsonMistake | undefined {
  if (/^\/[/*]/.test(text.slice(at, at + 2))) {
    return { what: "comment", ...placeOf(text, at) };
  }
  let before = at - 1;
  while (" \t\r\n".includes(text[before] ?? "-")) {
    before--;
  }
  const last = text[before] ?? "";
  if (text[at] === end && last === ",") {
    return { what: "comma", ...placeOf(text, before) };
  }
  return text[at] === "," && /[,[{]/.test(last) ? { what: "comma", ...placeOf(text, at) } : undefined;
}
