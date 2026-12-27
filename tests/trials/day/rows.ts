// The questions that the count of a day asks, and how often each was answered wrongly, in all and in each hour.
export const rowNames = [
  "the lists fit together",
  "every request has an end",
  "only what a fault allows goes wrong",
  "nobody waits too long, also in a fault",
  "a repeated request gets the usual answer",
  "each answer is about the right record",
  "nobody sees another company",
  "each new record is there once",
  "a refused request saves nothing",
  "each confirmed change is there once",
  "of several who change one version, one hears yes",
  "who saved something reads it everywhere",
  "the history has each change once, and who made it",
  "a letter for each payment, and no other",
  "each bill is written once",
  "each job runs soon, and again only after a fault",
  "every fault is over in time",
  "no job is left",
  "nothing of a killed server is left",
  "no server has an error in its log that no fault explains",
  "the app shows as many records as the database has",
] as const;
export type RowName = (typeof rowNames)[number];

export interface CountedRow {
  readonly row: RowName;
  /** How many requests, records or jobs it looked at. */
  readonly checked: number;
  readonly wrong: number;
  /** By the hour of the trial, from 0 on. Only those with a mistake. */
  readonly hours: Readonly<Record<number, number>>;
  readonly examples: readonly string[];
}

const mostExamples = 10;
const hourMs = 3_600_000;

export class Rows {
  readonly #rows = new Map(
    rowNames.map((row) => [
      row,
      { checked: 0, wrong: 0, hours: {} as Record<number, number>, examples: [] as string[] },
    ]),
  );
  #begin: number | undefined;

  /** The hours count from the first time that it hears of. */
  begin(at: number): void {
    this.#begin ??= at;
  }

  checked(row: RowName, count = 1): void {
    this.#of(row).checked += count;
  }

  wrong(row: RowName, at: number, what: string): void {
    const one = this.#of(row);
    const hour = Math.max(0, Math.floor((at - (this.#begin ?? at)) / hourMs));
    one.wrong += 1;
    one.hours[hour] = (one.hours[hour] ?? 0) + 1;
    if (one.examples.length < mostExamples) {
      one.examples.push(what);
    }
  }

  all(): readonly CountedRow[] {
    return [...this.#rows].map(([row, one]) => ({ row, ...one }));
  }

  #of(row: RowName) {
    const one = this.#rows.get(row);
    if (one === undefined) {
      throw new TypeError(`There is no row "${row}".`);
    }
    return one;
  }
}
