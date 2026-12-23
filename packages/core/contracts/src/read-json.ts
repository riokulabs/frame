// Reads JSON as JSON.parse does, and also says what that keeps to itself: repeated names, places and the order of the
// text (RFC 9 rules 3, 4, 13 and 18). It calls itself nowhere, so that no depth can end the process.

import { decode, goodStart, mistakeAt, type NotRead, placeOf, placesOf, type TextPlace } from "./json-text.ts";

/** Where a value stands: names in objects and numbers in lists, from the outside in. */
export type JsonPlace = readonly (string | number)[];

interface ValueRead {
  ok: true;
  value: unknown;
  /** Where a name begins that its object has already, once for each such name, in the order of the text. */
  repeatedAt: TextPlace[];
}
export type JsonRead =
  | (ValueRead & {
      /** The place of each value in the order of the text. A repeated name has one for each time. */
      places: JsonPlace[];
      /** The place of each name that stands more than once in its object, in the order of the second time. */
      repeated: JsonPlace[];
    })
  | NotRead;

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
  readonly repeatedAt: number[] = [];
  readonly #text: string;
  readonly #maximumDepth: number;
  /** Otherwise no value costs more than itself: a list of a million numbers has a million places. */
  readonly #withPlaces: boolean;
  readonly #open: (OpenObject | OpenList)[] = [];
  at = 0;

  constructor(text: string, maximumDepth: number, withPlaces: boolean) {
    this.#withPlaces = withPlaces;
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
    if (this.#withPlaces) {
      this.places.push(this.#placeHere());
    }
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
    const isList = Array.isArray(around.value);
    if (isList) {
      (around as OpenList).value.push(value);
    } else {
      setName(around as OpenObject, value);
    }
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

  #placeHere(): JsonPlace {
    return this.#open.map(({ key }) => key);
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
    const start = this.at;
    if (this.#text[start] !== '"') {
      this.#failBetween();
    }
    const name = this.#readText();
    around.key = name;
    if (around.names.has(name) && !around.repeated.has(name)) {
      around.repeated.add(name);
      this.repeatedAt.push(start);
      if (this.#withPlaces) {
        this.repeated.push(this.#placeHere());
      }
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
    (this.#text[this.at] ?? "-") <= " " && this.#takeAll(/[ \t\r\n]+/y); // A look costs less than a pattern.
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

function setName({ value: object, key }: OpenObject, value: unknown): void {
  if (key in object) {
    // Not by assignment: that would set the prototype for the name "__proto__".
    Object.defineProperty(object, key, { value, writable: true, enumerable: true, configurable: true });
  } else {
    object[key] = value;
  }
}

/**
 * Whoever reads bytes from a stranger has to limit their number before.
 * A list or an object inside more than `maximumDepth - 1` others is refused, whatever follows it.
 */
export function readJson(bytes: Uint8Array, maximumDepth: number): JsonRead;
/** Several times faster for a large text, and without a word of it but the value. */
export function readJson(bytes: Uint8Array, maximumDepth: number, only: "value"): ValueRead | NotRead;
export function readJson(bytes: Uint8Array, maximumDepth: number, only?: "value"): JsonRead | ValueRead {
  let text: string;
  try {
    text = decode(bytes);
  } catch {
    const start = goodStart(bytes);
    return { ok: false, reason: "encoding", ...placeOf(start, start.length) };
  }
  const reader = new Reader(text, maximumDepth, only === undefined);
  try {
    const value = reader.read();
    const read: ValueRead = { ok: true, value, repeatedAt: placesOf(text, reader.repeatedAt) };
    return only === undefined ? { ...read, places: reader.places, repeated: reader.repeated } : read;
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
