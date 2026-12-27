// How many records an answer has so far, for lists whose number is only known when they are read (RFC 27 rule 40).
import type { FoundRecord } from "@unpublished/contracts";
import { DataError } from "../error.ts";
import { most } from "./limits.ts";

/**
 * How often each record of one level stands in the answer, by its ID. It is read once, but each place where it stands gets a copy: a
 * customer with 100 tickets, brought along by each of these tickets, stands there 100 times.
 */
export type TimesInAnswer = ReadonlyMap<string, number>;

export class AnswerSize {
  #left = most.records;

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
    const times = new Map(records.map((record, index) => [record.id, timesOf(record, index)]));
    this.#left -= [...times.values()].reduce((sum, count) => sum + count, 0);
    if (this.#left < 0) {
      throw tooManyIn(place);
    }
    return times;
  }
}

/** The list is not cut: whoever adds up its records would get a wrong total, and not hear of it. */
const tooManyIn = (place: string): DataError =>
  new DataError(
    "data.query_too_large",
    `${place}: Expected: at most ${most.records} records in one answer, with all that come along. This list has more. ` +
      'Go through all of them with "each", add them up with "sum", or give a "limit" for the first ones.',
    [place],
  );
