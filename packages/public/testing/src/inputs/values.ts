// Valid values to fill a record or an input with (RFC 33 rule 24). An ID is for the caller to give: its record has to be there.
import type { Field, ValueShape } from "@unpublished/schema";

/** The one with this number, counted from 0, or undefined when there are not so many. */
type Row = (at: number, shape: ValueShape) => unknown;

const rows: Readonly<Record<Exclude<ValueShape["type"], "id">, Row>> = {
  string: (at, { max = Infinity }) => (letters(at).length <= max ? letters(at) : undefined),
  text: letters,
  integer: wholeNumber,
  float: (at) => at + 1.5,
  bigint: (at) => String(at + 1),
  decimal: (at, { precision = 1, scale = 0 }) => decimal(at, precision, scale),
  boolean: (at) => [true, false][at],
  enum: (at, { options = [] }) => options[at],
  date: (at) => moment(at).slice(0, 10),
  time: (at) => (at + 1 < secondsOfDay ? new Date((at + 1) * 1000).toISOString().slice(11, 19) : undefined),
  datetime: moment,
  zonedDatetime: (at) => ({ local: moment(at).slice(0, 19), zone: at % 2 === 0 ? "Europe/Berlin" : "Asia/Tokyo" }),
  // They do not overlap, so one thing can be taken in each.
  period: (at) => ({ start: moment(at), end: moment(at + 1) }),
  money: (at) => ({ amount: String(at + 1), currency: at % 2 === 0 ? "EUR" : "USD" }),
};
const secondsOfDay = 86_400;

/** a to z, then aa, ab and so on. */
function letters(at: number): string {
  const last = String.fromCharCode(97 + (at % 26));
  return at < 26 ? last : letters(Math.floor(at / 26) - 1) + last;
}

/** Those above 0 first, then those below. 0 only where nothing else fits. */
function wholeNumber(at: number, { min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER }: ValueShape) {
  const [lowest, highest] = [Math.max(min, 1), Math.min(max, -1)];
  const above = Math.max(0, max - lowest + 1);
  const below = Math.max(0, highest - min + 1);
  if (at < above) {
    return lowest + at;
  }
  if (at < above + below) {
    return highest - (at - above);
  }
  return at === 0 ? 0 : undefined;
}

/** Counts in the last digit after the point, so any precision has some. */
function decimal(at: number, precision: number, scale: number): string | undefined {
  const digits = String(at + 1);
  const padded = digits.padStart(scale + 1, "0");
  const fraction = scale === 0 ? "" : `.${padded.slice(-scale)}`;
  return digits.length > precision ? undefined : padded.slice(0, padded.length - scale) + fraction;
}

/** One on each day. On none of the first 80 is a clock changed. */
function moment(at: number): string {
  return new Date(Date.UTC(2026, 0, 1 + at, 8)).toISOString();
}

/** Why a field of this type gets no value from here. For a leak test, it shows nothing by itself. */
export const withoutValues: Readonly<Record<Exclude<Field["type"], ValueShape["type"]>, string>> = {
  relation: "It points to a record that has to be there.",
  number: "The workspace gives it out.",
  state: "A record starts in the first state, and only a transition changes it.",
  file: "No schema file can describe such a field yet.",
};

/**
 * As many as asked for, or all when the settings permit fewer, such as one for an enum with one option. All differ, also for
 * a database that does not tell capitals or spaces at the end apart. The same question gives the same values.
 */
export function validValues(
  shape: ValueShape & { readonly type: keyof typeof rows },
  count: number,
): readonly unknown[] {
  return Array.from({ length: count }, (_, at) => rows[shape.type](at, shape)).filter((value) => value !== undefined);
}
