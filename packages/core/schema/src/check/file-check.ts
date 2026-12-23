// Collects what is wrong in one schema file, and brings it in order (RFC 13 rules 10, 15, 20, 24 and 29).
import type { JsonPlace } from "@unpublished/contracts";
import type { SchemaCode, SchemaProblem } from "../problem.ts";
import { isTooLarge, listOf, placeText, shownPath, shownValue } from "../shown.ts";

/** What `readJson` gives for a file. */
export interface FileContent {
  value: Record<string, unknown>;
  places: readonly JsonPlace[];
  repeated: readonly JsonPlace[];
}

/** The keys that an object may have, each with the values that it may have, in words. */
export interface Keys {
  needed: Readonly<Record<string, string>>;
  optional: Readonly<Record<string, string>>;
  /** Keys that people expect here, and why they cannot stand here. */
  readonly refused?: Readonly<Record<string, { readonly message: string; readonly fix: string }>>;
}

/**
 * One place in the file, with those inside of it. A tree, because the whole path of each value as a text would take
 * minutes when a key is very long.
 */
interface Spot {
  /** Where in the text it stands: more than once if its key is repeated. */
  positions: number[];
  /** Nothing is checked inside of it. */
  isClosed: boolean;
  inside: Map<string | number, Spot>;
}

const newSpot = (): Spot => ({ positions: [], isClosed: false, inside: new Map() });

const repeatedKey = (file: string, place: JsonPlace, times: number): SchemaProblem => ({
  code: "schema.duplicate_key",
  message: `${shownValue(place.at(-1))} stands ${times} times in the same object.`,
  where: [{ file, place: placeText(place) }],
  fix: "keep one of them.",
});

interface Found {
  position: number;
  /** The key, if one is absent. */
  absent: string | undefined;
  problem: SchemaProblem;
}

export class FileCheck {
  readonly #file: string;
  readonly #textOf: (place: JsonPlace) => string;
  readonly #content: FileContent;
  readonly #whole = newSpot();
  readonly #found: Found[] = [];

  /** `textOf` writes a place, for a value that is no schema file. */
  constructor(file: string, content: FileContent, textOf: (place: JsonPlace) => string = placeText) {
    this.#textOf = textOf;
    this.#file = shownPath(file);
    this.#content = content;
    for (const [position, place] of content.places.entries()) {
      this.#spotOf(place).positions.push(position);
    }
    for (const place of content.repeated) {
      this.#spotOf(place).isClosed = true;
    }
  }

  #spotOf(place: JsonPlace): Spot {
    let spot = this.#whole;
    for (const part of place) {
      let next = spot.inside.get(part);
      if (next === undefined) {
        next = newSpot();
        spot.inside.set(part, next);
      }
      spot = next;
    }
    return spot;
  }

  /** Whether something around this place is closed. */
  #isInsideClosed(place: JsonPlace): boolean {
    let spot: Spot | undefined = this.#whole;
    for (const part of place) {
      if (spot?.isClosed) {
        return true;
      }
      spot = spot?.inside.get(part);
    }
    return false;
  }

  /** Reports one problem, at the first of its places. Nothing inside of them is checked any more. */
  refuse(code: SchemaCode, places: readonly [JsonPlace, ...JsonPlace[]], message: string, fix: string): void {
    for (const place of places) {
      this.#spotOf(place).isClosed = true;
    }
    this.#add(this.#spotOf(places[0]).positions[0] ?? 0, code, places, message, fix);
  }

  /** Whether something is reported for this place already, so that nothing else is checked there. */
  isClosed(place: JsonPlace): boolean {
    return this.#spotOf(place).isClosed;
  }

  /** Reports each key that is absent. */
  need(place: JsonPlace, value: Readonly<Record<string, unknown>>, needed: Keys["needed"]): void {
    const absent = Object.keys(needed).filter((key) => !Object.hasOwn(value, key));
    const position = this.#spotOf(place).positions[0] ?? 0;
    for (const key of absent) {
      const message = `"${key}" is missing. It has to be ${needed[key]}.`;
      this.#add(position, "schema.missing_key", [place], message, `add "${key}".`, key);
    }
  }

  /**
   * Reports each key that is absent or unknown. Gives those whose values can be checked, so none that stands twice:
   * that is reported at the end.
   */
  keysOf(
    place: JsonPlace,
    value: Readonly<Record<string, unknown>>,
    { needed, optional, refused = {} }: Keys,
  ): string[] {
    this.need(place, value, needed);
    const known = [...Object.keys(needed), ...Object.keys(optional)];
    return Object.keys(value).filter((key) => {
      const at = [...place, key];
      if (this.isClosed(at)) {
        return false;
      }
      const reason = Object.hasOwn(refused, key) ? refused[key] : undefined;
      if (reason !== undefined) {
        this.refuse("schema.unknown_key", [at], reason.message, reason.fix);
        return false;
      }
      if (!known.includes(key)) {
        const message = `${shownValue(key)} is no key here. These may stand here: ${listOf(known)}.`;
        this.refuse("schema.unknown_key", [at], message, "take it out, or correct it.");
        return false;
      }
      return true;
    });
  }

  /** Reports each entry of a list that stands there more than once, with all its places (rule 24). */
  refuseTwice(entries: readonly { place: JsonPlace; value: unknown }[]): void {
    // JSON.stringify alone writes a number that is too large as null.
    const textOf = (value: unknown) =>
      JSON.stringify(value, (_, part) => (isTooLarge(part) ? { tooLarge: `${part}` } : part));
    for (const same of Map.groupBy(entries, ({ value }) => textOf(value)).values()) {
      const [first, ...others] = same.map(({ place }) => place);
      if (first !== undefined && others.length > 0) {
        const message = `${shownValue(same[0]?.value)} stands ${same.length} times in this list.`;
        this.refuse("schema.invalid_value", [first, ...others], message, "keep one of them.");
      }
    }
  }

  /** The problem of a key that stands more than once in its object. */
  repeated(place: JsonPlace): SchemaProblem | undefined {
    const { positions } = this.#spotOf(place);
    return positions.length > 1 ? repeatedKey(this.#file, place, positions.length) : undefined;
  }

  /** All problems in the order of the text, with those that need no knowledge of the format. */
  finish(): SchemaProblem[] {
    const { value: content, places } = this.#content;
    for (const [position, place] of places.entries()) {
      if (this.#isInsideClosed(place)) {
        continue;
      }
      const { positions, isClosed } = this.#spotOf(place);
      if (positions.length > 1) {
        if (positions[1] === position) {
          const problem = repeatedKey(this.#file, place, positions.length);
          this.#found.push({ position, absent: undefined, problem });
        }
      } else if (!isClosed && isTooLarge(valueAt(content, place))) {
        const message = "This number is too large to be read.";
        this.#add(position, "schema.invalid_value", [place], message, "write a smaller one.");
      }
    }
    return this.#found.sort(inOrder).map(({ problem }) => problem);
  }

  #add(
    position: number,
    code: SchemaCode,
    places: readonly JsonPlace[],
    message: string,
    fix: string,
    absent?: string,
  ): void {
    const where = places.map((place) => ({
      file: this.#file,
      ...(place.length === 0 ? {} : { place: this.#textOf(place) }),
    }));
    this.#found.push({ position, absent, problem: { code, message, where, fix } });
  }
}

/** By the text, and absent keys of one object by their names. */
const inOrder = (a: Found, b: Found) =>
  a.position - b.position || Number((a.absent ?? "") > (b.absent ?? "")) - Number((a.absent ?? "") < (b.absent ?? ""));

const valueAt = (content: unknown, place: JsonPlace) =>
  place.reduce((holder, part) => (holder as Record<string | number, unknown>)[part], content);
