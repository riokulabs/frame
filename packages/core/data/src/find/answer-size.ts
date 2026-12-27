// How many records an answer has so far, for lists whose number is only known when they are read (RFC 27 rule 40).
import type { FoundRecord } from "@unpublished/contracts";
import type { ConditionFault } from "@unpublished/schema";
import { DataError } from "../error.ts";
import { most } from "./limits.ts";

/**
 * How often each record of one level stands in the answer, by its ID. It is read once, but each place where it stands gets a copy: a
 * customer with 100 tickets, brought along by each of these tickets, stands there 100 times.
 */
export type TimesInAnswer = ReadonlyMap<string, number>;

export class AnswerSize {
  /** No list in it is complete, so what the question may ask for was looked at before. */
  readonly isLimited: boolean;
  #left = most.records;

  constructor(isLimited: boolean) {
    this.isLimited = isLimited;
  }

  /** More records than this do not fit in any case. Whoever reads a complete list reads one more, so that `add` refuses it. */
  get left(): number {
    return this.#left;
  }

  /** Counts these records with the lists that they stand in. `place`: the name of the list, or where it stands in `include`. */
  add(
    records: readonly FoundRecord[],
    timesOf: (record: FoundRecord, index: number) => number,
    place: string,
  ): TimesInAnswer {
    const times = new Map<string, number>();
    for (const [index, record] of records.entries()) {
      const count = timesOf(record, index);
      this.#left -= count;
      // With several links, one record can stand in the lists of many.
      times.set(record.id, (times.get(record.id) ?? 0) + count);
    }
    if (this.#left < 0) {
      throw tooManyIn(place);
    }
    return times;
  }
}

/** Of the records that a question names with its limits, before anything is read. */
export const isOfRecords = ({ field, limit }: ConditionFault): boolean =>
  field === "include" && limit?.most === most.records;

const forTooMany = new WeakSet<object>();
/** With fewer records in its first list, the question may go through. */
export const isTooManyRecords = (error: unknown): boolean => error instanceof DataError && forTooMany.has(error);
export function markTooMany(error: DataError): DataError {
  forTooMany.add(error);
  return error;
}

/** The list is not cut: whoever adds up its records would get a wrong total, and not hear of it. */
const tooManyIn = (place: string): DataError =>
  markTooMany(
    new DataError(
      "data.query_too_large",
      `${place}: Expected: at most ${most.records} records in one answer, with all that come along. This list has more. ` +
        'Go through all of them with "each", add them up with "sum", or give a "limit" for the first ones.',
      [place],
    ),
  );
