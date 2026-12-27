// How the code of an app writes to the log. The types find mistakes early. What may really stand there is checked when the
// app runs, because after `any` everything compiles.

let makeShown: (text: string) => Shown;
let readShown: (value: object) => string | undefined;

/** A text that may stand in the log although the app cannot know what is in it. */
export class Shown {
  // Private, so that no other object fits this type.
  readonly #text: string;

  private constructor(text: string) {
    this.#text = text;
  }

  static {
    makeShown = (text) => new Shown(text);
    readShown = (value) => (#text in value ? value.#text : undefined);
  }
}

/**
 * Puts a text into the log that is no word of the app, such as an address. Everybody who reads the log can read it, so the
 * entry says that it is there.
 */
export function shown(text: string): Shown {
  return makeShown(text);
}
/** Nothing for anything else. It runs no code of `value`. */
export const textOfShown = (value: unknown): unknown =>
  typeof value === "object" && value !== null ? readShown(value) : undefined;

type LogValue = number | bigint | boolean | string | null | undefined | Shown;
/** A text that TypeScript does not know to the last letter is no key of its own, and so it is told apart. */
export type Fixed<T extends string, Otherwise = "Write the text out, and put what changes into the values."> =
  // biome-ignore lint/complexity/noBannedTypes: any object, also one without this key, is what is asked here.
  {} extends Record<T, 1> ? Otherwise : T;
export type Checked<V> = string extends keyof V
  ? "Write the names out."
  : {
      readonly [N in keyof V]: N extends "error"
        ? unknown
        : V[N] extends LogValue
          ? V[N]
          : "A number, a yes or no, an ID, or shown(text).";
    };
type Write = <const T extends string, const V extends object>(text: T & Fixed<T>, values?: V & Checked<V>) => void;

/**
 * Each entry has the number of the request by itself. The text has to be written out in the code. A value is a number, a yes
 * or no, an ID, or a word of the app, such as the name of a state. Any other text needs `shown`. What is thrown goes under
 * `error`, and only its code and its places are there. What does not fit is left out, and counted.
 */
export interface Log {
  readonly info: Write;
  readonly warn: Write;
  readonly error: Write;
}

/** A promise of the same value, without what a client may have added to its own, such as `.json()`. */
type Measured<Given> = Given extends Promise<unknown> ? Promise<Awaited<Given>> : Given;

/**
 * Runs `run` once and gives what it gives, or throws what it throws. For a promise, it gives one of the same value. If the request is slow, its line in the log says how long
 * this took. The name has to be written out in the code, and has 60 characters at most.
 */
export type Measure = <const T extends string, Given>(
  name: T & Fixed<T, "Write the name out.">,
  run: () => Given,
) => Measured<Given>;

/** For whoever runs code of an app and measures nothing. */
export const noMeasure = ((_, run) => run()) as Measure;

/** For whoever runs code of an app and keeps no log. */
export const noLog: Log = Object.freeze({ info() {}, warn() {}, error() {} });
