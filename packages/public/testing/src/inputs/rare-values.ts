// Values that databases treat differently, for each type of a field (the table of RFC 33 rule 32).
import type { Field } from "@unpublished/schema";

type FieldOf<Type> = Field & { readonly type: Type };
/** Two records of the collection that a relation points to. */
type Records = readonly [first: string, second: string];
type Rows = {
  readonly [Type in Field["type"]]: (field: FieldOf<Type>, records: Records) => readonly unknown[];
};

const smile = "\u{1f600}"; // 4 bytes, and two units in JavaScript.
const texts = [
  ...["", "a", "A", "\u00e1", "a\u0301", "\u00e4", "z", "ss", "\u00df", "i", "I", "\u0131", "\u0130"],
  ...["a ", " a", "a\t", "\ta", "%", "_", "\\", "'", "\ufffd", smile],
];
const mostBytes = 1_000_000;

const [firstMoment, lastMoment] = ["1000-01-01T00:00:00Z", "9999-12-31T23:59:59.999Z"];
const datetimes = [
  ...[firstMoment, lastMoment, "2028-02-29T12:00:00Z", "2026-12-31T23:59:59.999Z", "2027-01-01T00:00:00.000Z"],
  // The clock in Berlin goes forward, and back.
  ...["2026-03-29T01:00:00Z", "2026-10-25T01:00:00.5Z"],
];

function decimals(precision: number, scale: number): readonly string[] {
  const all = (digits: string) => {
    const before = digits.slice(0, precision - scale) || "0";
    return scale === 0 ? before : `${before}.${digits.slice(precision - scale)}`;
  };
  const largest = all("9".repeat(precision));
  return ["0", "1", "-1", `-${largest}`, largest, all("1234567890".repeat(4).slice(0, precision))];
}

const rows: Rows = {
  string: ({ max }) => [...texts, smile.repeat(max)],
  text: () => [...texts, smile.repeat(mostBytes / 4)],
  integer: ({ min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER }) => [0, -0, 1, -1, min, max],
  float: () => [0, -0, 1, -1, -Number.MAX_VALUE, Number.MAX_VALUE, Number.MIN_VALUE, 0.30000000000000004],
  bigint: () => ["0", "1", "-1", "-9223372036854775808", "9223372036854775807"],
  decimal: ({ precision, scale }) => decimals(precision, scale),
  boolean: () => [true, false],
  enum: ({ options }) => options.slice(0, 20),
  date: () => ["1000-01-01", "9999-12-31", "2028-02-29", "2026-12-31", "2027-01-01", "2026-03-29"],
  time: () => ["00:00:00", "23:59:59"],
  datetime: () => datetimes,
  zonedDatetime: () => [
    // The first and the last day whose moment has a year with four digits in every zone.
    // At that time, no clock is further ahead than the first, or further behind than the last.
    { local: "1000-01-02T00:00:00", zone: "America/Metlakatla" },
    { local: "9999-12-30T23:59:59", zone: "Etc/GMT+12" },
    // No clock in Berlin shows this one, and each shows the next one twice.
    { local: "2026-03-29T02:30:00", zone: "Europe/Berlin" },
    { local: "2026-10-25T02:30:00", zone: "Europe/Berlin" },
    { local: "2028-02-29T12:00:00", zone: "America/Argentina/ComodRivadavia" },
  ],
  period: () => [
    { start: firstMoment, end: null },
    { start: firstMoment, end: lastMoment },
    { start: "9999-12-31T23:59:59.998Z", end: lastMoment },
  ],
  money: () => [...decimals(19, 4).map((amount) => ({ amount, currency: "AAA" })), { amount: "1", currency: "ZZZ" }],
  relation: (field, [first, second]) =>
    "many" in field ? [[], [first], [first, second], [second, first]] : [null, first],
  // Nobody gives these (see `withoutValues`).
  number: () => [],
  state: () => [],
  file: () => [],
};

/** `null` means no value. The settings of the field may permit less: what is refused then is an answer too. */
export function rareValues(field: Field, records: Records): readonly unknown[] {
  const row = rows[field.type] as (field: Field, records: Records) => readonly unknown[];
  const values = [...row(field, records)];
  if ("required" in field && !field.required) {
    values.push(null);
  }
  // `Set` would take 0 and -0 for the same.
  return values.filter((value, at) => values.findIndex((other) => Object.is(other, value)) === at);
}
