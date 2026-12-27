// The code of a migration: a function that works out new fields of a record from its old ones.

/** What `changeRecords` gives. The run reads it in a process of its own. */
export interface RecordChange {
  /** Never there. It keeps an object of somebody's own from being taken for one. */
  readonly isRecordChange: true;
}

export interface GivenRecordChange {
  readonly collection: unknown;
  readonly from: unknown;
  readonly to: unknown;
  readonly change: unknown;
}

const known = new WeakMap<object, GivenRecordChange>();

/**
 * `change` gets the fields in `from`, as they were before this migration, and gives those in `to`, which are new. It is called
 * for one record after the other, so it can use nothing else: no other record, no file, and not the time of day.
 */
export const changeRecords =
  <Before, After>() =>
  <
    C extends keyof Before & keyof After & string,
    From extends keyof Before[C] & string,
    To extends keyof After[C] & string,
  >(
    collection: C,
    code: {
      readonly from: readonly From[];
      readonly to: readonly To[];
      change(record: Readonly<Pick<Before[C], From>>): Pick<After[C], To>;
    },
  ): RecordChange => {
    const made = Object.freeze(Object.create(null)) as RecordChange;
    const { from, to, change } = code;
    known.set(made, { collection, from, to, change });
    return made;
  };

/** Nothing for what `changeRecords` did not make. Nothing in it is checked. */
export const readRecordChange = (value: unknown): GivenRecordChange | undefined =>
  typeof value === "object" && value !== null ? known.get(value) : undefined;
