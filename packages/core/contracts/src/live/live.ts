// What a route hands on so that a page hears of changes (RFC 68 rules 1 to 3).

export interface AskedChanges {
  /** The name of the collection. */
  readonly collection: string;
  /** As in `find`. Absent: every record that the listener may read. */
  readonly where?: unknown;
}

/** The whole answer of a route: a stream that says which records have changed. It has nothing that code can read. */
export class Changes {
  readonly #asked: AskedChanges;

  constructor(asked: AskedChanges) {
    this.#asked = asked;
  }

  /** Nothing for any other value. What only looks like one is none. */
  static askedIn(value: unknown): AskedChanges | undefined {
    return typeof value === "object" && value !== null && #asked in value ? value.#asked : undefined;
  }

  toJSON(): never {
    throw new TypeError(
      "What changes gives is the whole answer of a route. Return it alone, and not as a part of another value.",
    );
  }
}
