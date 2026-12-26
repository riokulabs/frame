/// <reference lib="esnext.temporal" preserve="true" />
// Reads the times of work at fixed times as an author writes them, and says of each mistake what is possible in its place.
import { safeValue } from "@unpublished/contracts";

/** Every so many minutes, from midnight in UTC on. */
export interface Interval {
  readonly minutes: number;
}
/** At one time of the day, on each day that fits. */
export interface AtTime {
  readonly at: Temporal.PlainTime;
  readonly fits: (day: Temporal.PlainDate) => boolean;
}
export interface Times {
  readonly zone: string;
  readonly each: readonly (Interval | AtTime)[];
}
export interface TimeProblem {
  readonly code: "job.invalid_schedule";
  /** Such as `times[1]` or `zone`. */
  readonly at: string;
  readonly message: string;
  readonly fix: string;
}
type Mistake = Pick<TimeProblem, "message" | "fix">;

const mostTimes = 24;
const longestZone = 100;
const days = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
/** How many of them a day has, and how long one is. */
const units = { minute: { inDay: 1_440, minutes: 1 }, hour: { inDay: 24, minutes: 60 } } as const;

const interval = /^(\d{1,9}) (minute|hour)(s?)$/;
const atTime = new RegExp(`^(day|weekday|${days.join("|")}|month on (?:the last day|\\d{1,9})) at (\\S+)$`);
const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

const forms =
  'write a time such as "15 minutes", "6 hours", "day at 08:00", "monday at 08:00", "weekday at 08:00", ' +
  '"month on 1 at 08:00" or "month on the last day at 23:00".';
const list = `write one text, or a list of 1 to ${mostTimes}.`;

const counted = (count: number, unit: string) => `"${count} ${unit}${count === 1 ? "" : "s"}"`;

function readInterval(text: string, unit: keyof typeof units, count: number): Interval | Mistake {
  const { inDay, minutes } = units[unit];
  if (count === 0 || inDay % count !== 0) {
    const possible = Array.from({ length: inDay }, (_, index) => index + 1).filter((one) => inDay % one === 0);
    const near = [possible.findLast((one) => one < count), possible.find((one) => one > count)];
    const fix = near.flatMap((one) => (one === undefined ? [] : [counted(one, unit)])).join(" or ");
    return { message: `${safeValue(text)} does not divide a day evenly.`, fix: `write ${fix}.` };
  }
  return `"${text}"` === counted(count, unit)
    ? { minutes: count * minutes }
    : { message: `${safeValue(text)} has the wrong ending.`, fix: `write ${counted(count, unit)}.` };
}

/** Nothing if no month has this day. */
function fitting(word: string): AtTime["fits"] | undefined {
  if (word === "day") {
    return () => true;
  }
  if (word === "weekday") {
    return ({ dayOfWeek }) => dayOfWeek <= 5;
  }
  if (days.includes(word)) {
    return ({ dayOfWeek }) => dayOfWeek === days.indexOf(word) + 1;
  }
  if (word === "month on the last day") {
    return ({ day, daysInMonth }) => day === daysInMonth;
  }
  const [, number = ""] = /^month on ([1-9]\d?)$/.exec(word) ?? [];
  const wanted = Number(number);
  return wanted >= 1 && wanted <= 31 ? ({ day }) => day === wanted : undefined;
}

function readText(text: unknown): Interval | AtTime | Mistake {
  if (typeof text !== "string") {
    return { message: "is no text.", fix: forms };
  }
  const [, count, unit] = interval.exec(text) ?? [];
  if (unit === "minute" || unit === "hour") {
    return readInterval(text, unit, Number(count));
  }
  const [, word, time = ""] = atTime.exec(text) ?? [];
  if (word === undefined) {
    return { message: `${safeValue(text)} is no time that can be read.`, fix: forms };
  }
  const fits = fitting(word);
  if (fits === undefined) {
    const fix = 'write a day from 1 to 31, or "the last day".';
    return { message: `${safeValue(text)} has no day that a month has.`, fix };
  }
  if (!clock.test(time)) {
    const fix = "write two digits, a colon and two digits, from 00:00 to 23:59.";
    return { message: `${safeValue(text)} has no time that a day has.`, fix };
  }
  return { at: Temporal.PlainTime.from(time), fits };
}

/** `Temporal` also takes "+02:00", and reads a zone out of a time such as "T00Z". Neither is a name. */
function isZone(zone: unknown): zone is string {
  if (typeof zone !== "string" || zone.length > longestZone || !/^[A-Za-z]/.test(zone)) {
    return false;
  }
  try {
    const { timeZoneId } = Temporal.Instant.fromEpochMilliseconds(0).toZonedDateTimeISO(zone);
    return timeZoneId.toLowerCase() === zone.toLowerCase();
  } catch {
    return false; // Its error quotes the text, so it goes no further.
  }
}

type ReadText = { readonly at: string } & ({ readonly one: Interval | AtTime } | { readonly mistake: Mistake });

function readList(times: unknown): readonly ReadText[] {
  if (typeof times === "string") {
    return [{ at: "times", ...readOne([times], 0) }];
  }
  if (!Array.isArray(times)) {
    return [{ at: "times", mistake: { message: "is neither a text nor a list of them.", fix: list } }];
  }
  if (times.length === 0 || times.length > mostTimes) {
    return [{ at: "times", mistake: { message: `has ${times.length} texts.`, fix: list } }];
  }
  // Also the gaps of a list, which `map` would pass over.
  return Array.from(times, (_, index) => ({ at: `times[${index}]`, ...readOne(times, index) }));
}

function readOne(texts: readonly unknown[], index: number) {
  const text = texts[index];
  const read = readText(text);
  if ("message" in read) {
    return { mistake: read };
  }
  const isRepeated = texts.indexOf(text) < index;
  return isRepeated
    ? { mistake: { message: `${safeValue(text)} stands there already.`, fix: "take it out." } }
    : { one: read };
}

/** `times` is one text or a list of them. Gives every mistake at once. */
export function readTimes(
  times: unknown,
  zone: unknown = "UTC",
): { readonly ok: true; readonly times: Times } | { readonly ok: false; readonly problems: readonly TimeProblem[] } {
  const read = readList(times);
  const problems = read.flatMap((part): TimeProblem[] =>
    "mistake" in part ? [{ code: "job.invalid_schedule", at: part.at, ...part.mistake }] : [],
  );
  if (!isZone(zone)) {
    const fix = "write the name of a time zone, such as Europe/Berlin.";
    problems.push({ code: "job.invalid_schedule", at: "zone", message: `${safeValue(zone)} is no time zone.`, fix });
    return { ok: false, problems };
  }
  return problems.length > 0
    ? { ok: false, problems }
    : { ok: true, times: { zone, each: read.flatMap((part) => ("one" in part ? [part.one] : [])) } };
}
