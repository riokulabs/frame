// Reads JSON as JSON.parse does, and also says what that keeps to itself: repeated names, places and the order of the
// text (RFC 9 rules 3, 4, 13 and 18). It calls itself nowhere, so that no depth can end the process.

import { decode, goodStart, type JsonMistake, mistakeAt, placeOf } from "./json-text.ts";

/** Where a value stands: names in objects and numbers in lists, from the outside in. */
export type JsonPlace = readonly (string | number)[];

export type JsonRead =
  | {
      ok: true;
      value: unknown;
      /** The place of each value in the order of the text. A repeated name has one for each time. */
      places: JsonPlace[];
      /** The place of each name that stands more than once in its object, in the order of the second time. */
      repeated: JsonPlace[];
    }
  /** Line and column count from 1, in Unicode characters. They are of the first character that cannot be, or that opens too much. */
  | {
      ok: false;
      reason: "encoding" | "syntax" | "depth";
      line: number;
      column: number;
      /** What is wrong, if it is one of the two mistakes that beginners make. Its place can be before the other one. */
      mistake?: JsonMistake;
    };

interface OpenObject {
  value: Record<string, unknown>;
  names: Set<string>;
  repeated: Set<string>;
  key: string;
}
interface OpenList {
  value: unknown[];
  key: number;
}

class Refused extends Error {
  readonly reason: "syntax" | "depth";
  /** What would close the object or the list there. Undefined within a text, a number or a word. */
  readonly end: string | undefined;
  constructor(reason: "syntax" | "depth", end?: string) {
    super(reason);
    this.reason = reason;
    this.end = end;
  }
}

class Reader {
  readonly places: JsonPlace[] = [];
  readonly repeated: JsonPlace[] = [];
  readonly #text: string;
  readonly #maximumDepth: number;
  readonly #open: (OpenObject | OpenList)[] = [];
  at = 0;

  constructor(text: string, maximumDepth: number) {
    this.#text = text;
    this.#maximumDepth = maximumDepth;
  }

  read(): unknown {
    while (true) {
      let value = this.#start();
      if (value === undefined) {
        continue; // A list or an object with something in it was opened.
      }
      while (!this.#goOn(value)) {
        const closed = this.#open.pop();
        if (closed === undefined) {
          return value;
        }
        value = closed.value;
      }
    }
  }

  /** Reads a value, or only its start: then the result is undefined, which no JSON gives. */
  #start(): unknown {
    this.#skipSpace();
    this.places.push(this.#open.map(({ key }) => key));
    if (this.#take("{")) {
      this.#push({ value: {}, names: new Set(), repeated: new Set(), key: "" });
      return this.#closes("}") ? this.#open.pop()?.value : this.#readName();
    }
    if (this.#take("[")) {
      this.#push({ value: [], key: 0 });
      return this.#closes("]") ? this.#open.pop()?.value : undefined;
    }
    return this.#readSingle();
  }

  /** Puts a finished value where it belongs. True if another one follows there, false if that place is closed. */
  #goOn(value: unknown): boolean {
    const around = this.#open.at(-1);
    if (around === undefined) {
      this.#skipSpace();
      return this.at < this.#text.length ? this.#failBetween() : false;
    }
    // Not by assignment: that would set the prototype for the name "__proto__".
    Object.defineProperty(around.value, around.key, { value, writable: true, enumerable: true, configurable: true });
    const isList = Array.isArray(around.value);
    if (this.#closes(isList ? "]" : "}")) {
      return false;
    }
    if (!this.#take(",")) {
      this.#failBetween();
    }
    if (isList) {
      (around as OpenList).key++;
    } else {
      this.#readName();
    }
    return true;
  }

  #push(open: OpenObject | OpenList): void {
    if (this.#open.length === this.#maximumDepth) {
      this.at--;
      throw new Refused("depth");
    }
    this.#open.push(open);
  }

  #readName(): undefined {
    const around = this.#open.at(-1) as OpenObject;
    this.#skipSpace();
    if (this.#text[this.at] !== '"') {
      this.#failBetween();
    }
    const name = this.#readText();
    around.key = name;
    if (around.names.has(name) && !around.repeated.has(name)) {
      around.repeated.add(name);
      this.repeated.push(this.#open.map(({ key }) => key));
    }
    around.names.add(name);
    this.#skipSpace();
    if (!this.#take(":")) {
      this.#failBetween();
    }
  }

  #readSingle(): unknown {
    switch (this.#text[this.at]) {
      case '"':
        return this.#readText();
      case "t":
        return this.#readWord("true", true);
      case "f":
        return this.#readWord("false", false);
      case "n":
        return this.#readWord("null", null);
      default:
        return /[-0-9]/.test(this.#text[this.at] ?? "") ? this.#readNumber() : this.#failBetween();
    }
  }

  #readWord<T>(word: string, value: T): T {
    for (const letter of word) {
      if (!this.#take(letter)) {
        this.#fail();
      }
    }
    return value;
  }

  #readNumber(): number {
    const start = this.at;
    this.#take("-");
    if (!this.#take("0")) {
      this.#takeDigits();
    }
    if (this.#take(".")) {
      this.#takeDigits();
    }
    if (this.#take("e") || this.#take("E")) {
      this.#take("+") || this.#take("-");
      this.#takeDigits();
    }
    return Number(this.#text.slice(start, this.at));
  }

  #takeDigits(): void {
    if (!this.#takeAll(/[0-9]+/y)) {
      this.#fail();
    }
  }

  #readText(): string {
    const start = this.at++;
    while (!this.#take('"')) {
      if (this.#take("\\")) {
        this.#takeEscape();
      } else if (!this.#takeAll(/[^"\\\p{Cc}]+/uy)) {
        // JSON forbids only the first 32 of the characters that control something.
        if ((this.#text.codePointAt(this.at) ?? 0) < 32) {
          this.#fail();
        }
        this.at++;
      }
    }
    return JSON.parse(this.#text.slice(start, this.at));
  }

  #takeEscape(): void {
    if (this.#take("u")) {
      for (let digit = 0; digit < 4; digit++) {
        if (!this.#takeAll(/[0-9a-fA-F]/y)) {
          this.#fail();
        }
      }
    } else if (!this.#takeAll(/["\\/bfnrt]/y)) {
      this.#fail();
    }
  }

  #closes(end: "}" | "]"): boolean {
    this.#skipSpace();
    return this.#take(end);
  }

  #skipSpace(): void {
    this.#takeAll(/[ \t\r\n]+/y);
  }

  #take(character: string): boolean {
    const found = this.#text[this.at] === character;
    this.at += found ? 1 : 0;
    return found;
  }

  #takeAll(pattern: RegExp): boolean {
    pattern.lastIndex = this.at;
    const found = pattern.test(this.#text);
    this.at = found ? pattern.lastIndex : this.at;
    return found;
  }

  #fail(): never {
    throw new Refused("syntax");
  }

  #failBetween(): never {
    const around = this.#open.at(-1);
    throw new Refused("syntax", around === undefined ? "" : Array.isArray(around.value) ? "]" : "}");
  }
}

/**
 * Whoever reads bytes from a stranger has to limit their number before.
 * A list or an object inside more than `maximumDepth - 1` others is refused, whatever follows it.
 */
export function readJson(bytes: Uint8Array, maximumDepth: number): JsonRead {
  let text: string;
  try {
    text = decode(bytes);
  } catch {
    const start = goodStart(bytes);
    return { ok: false, reason: "encoding", ...placeOf(start, start.length) };
  }
  const reader = new Reader(text, maximumDepth);
  try {
    return { ok: true, value: reader.read(), places: reader.places, repeated: reader.repeated };
  } catch (error) {
    if (error instanceof Refused) {
      const mistake = error.end === undefined ? undefined : mistakeAt(text, reader.at, error.end);
      return {
        ...{ ok: false, reason: error.reason, ...placeOf(text, reader.at) },
        ...(mistake === undefined ? {} : { mistake }),
      };
    }
    throw error;
  }
}
