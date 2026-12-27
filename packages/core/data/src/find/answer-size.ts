// How large an answer is so far, in records and in the bytes of its texts.
import type { FoundRecord } from "@unpublished/contracts";
import { roomForTexts } from "@unpublished/database";
import type { ConditionFault } from "@unpublished/schema";
import { DataError, RaisedDataError, tooBusy } from "../error.ts";
import { bytesInJson } from "../text-size.ts";
import { most } from "./limits.ts";
import type { Wanted } from "./statement.ts";

/**
 * How often each record of one level stands in the answer, by its ID. It is read once, but each place where it stands gets a copy: a
 * customer with 100 tickets, brought along by each of these tickets, stands there 100 times.
 */
export type TimesInAnswer = ReadonlyMap<string, number>;

/** The records of a list, or of all lists at one place together. */
export interface CountedRecords {
  readonly records: readonly FoundRecord[];
  readonly wanted: readonly Wanted[];
  readonly timesOf: (record: FoundRecord, index: number) => number;
  /** The name of the list, or where it stands in `include`. */
  readonly place: string;
  /** The texts of its first record do not count. So each record can be read by itself, whatever stands in it. */
  readonly isFirstFree?: boolean;
}

export class AnswerSize {
  #left = most.records;
  #bytesLeft = most.textBytes;
  /** With the texts that do not count for the limit of an answer: they take memory too. */
  #inMemory = 0;
  readonly #loop: object | undefined;

  /** `loop`: the answer is a page for this loop. */
  constructor(loop?: object) {
    this.#loop = loop;
  }

  /** More records than this do not fit in any case. Whoever reads a complete list reads one more, so that `add` refuses it. */
  get left(): number {
    return this.#left;
  }

  /** Refuses them if they do not fit, or if others fill the memory. In place of a text, its size in bytes is good too. */
  check({ records, wanted, timesOf, place, isFirstFree = false }: CountedRecords) {
    const texts = wanted.filter(({ field }) => field?.type === "text").map(({ name }) => name);
    let [count, bytes, inMemory] = [0, 0, 0];
    for (const [index, record] of records.entries()) {
      const times = timesOf(record, index);
      count += times;
      const own = times * texts.reduce((sum, name) => sum + bytesIn(record[name]), 0);
      inMemory += own;
      bytes += isFirstFree && index === 0 ? 0 : own;
    }
    if (count > this.#left) {
      throw tooMuchIn(place, `${most.records} records, with all that come along`, fewerRecords);
    }
    if (bytes > this.#bytesLeft) {
      throw tooMuchIn(place, `${most.textBytes} bytes in its fields of the type text`, lessText);
    }
    if (!roomForTexts(this.#inMemory + inMemory, this.#loop)) {
      throw tooBusy();
    }
    return { count, bytes, inMemory };
  }

  /** Counts these records with the lists that they stand in. */
  add(counted: CountedRecords): TimesInAnswer {
    const { count, bytes, inMemory } = this.check(counted);
    this.#inMemory += inMemory;
    this.#left -= count;
    this.#bytesLeft -= bytes;
    const times = new Map<string, number>();
    for (const [index, record] of counted.records.entries()) {
      // With several links, one record can stand in the lists of many.
      times.set(record.id, (times.get(record.id) ?? 0) + counted.timesOf(record, index));
    }
    return times;
  }
}

const bytesIn = (value: unknown): number =>
  typeof value === "number" ? value : typeof value === "string" ? bytesInJson(value) : 0;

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
const tooMuchIn = (place: string, limit: string, fix: string): DataError =>
  markTooMany(
    new RaisedDataError(
      "data.query_too_large",
      `${place}: With this list, the answer would have more than ${limit}. ${fix}`,
      [place],
    ),
  );
const fewerRecords =
  'Go through all of them with "each", let the database work it out with "sum" or "count", or give a "limit" for the first ones.';
const lessText =
  'Leave these fields out with "select", ask for fewer records with a smaller "limit", or go through them in code with "each".';
