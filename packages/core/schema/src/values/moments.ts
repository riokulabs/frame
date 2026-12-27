/// <reference lib="esnext.temporal" />
// Days, times and time zones (RFC 14 rule 45). The calendar is the one of ISO 8601, without leap seconds.

const day = /^([1-9][0-9]{3})-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;
const clock = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]$/;
const moment = /^(.{10})T(.{8})(?:\.([0-9]{1,3}))?Z$/;

function isDay(text: string): boolean {
  const [, year, month, date] = day.exec(text) ?? [];
  // Day 0 of the next month is the last day of this one.
  return year !== undefined && Number(date) <= new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
}

const isLocal = (text: string): boolean => text[10] === "T" && isDay(text.slice(0, 10)) && clock.test(text.slice(11));

/** The milliseconds since 1970, or undefined when the text is no moment. Two texts can name the same one. */
export function millisecondsOf(value: unknown): number | undefined {
  const [, date = "", time = "", fraction = ""] = (typeof value === "string" && moment.exec(value)) || [];
  return isLocal(`${date}T${time}`) ? Date.parse(`${date}T${time}.${fraction.padEnd(3, "0")}Z`) : undefined;
}

export const checkDate = (value: unknown): string | undefined =>
  typeof value === "string" && isDay(value)
    ? undefined
    : "a day that exists, as YYYY-MM-DD, from the year 1000 to 9999";

export const checkTime = (value: unknown): string | undefined =>
  typeof value === "string" && clock.test(value) ? undefined : "a time, as HH:MM:SS, up to 23:59:59";

export const checkDatetime = (value: unknown): string | undefined =>
  millisecondsOf(value) !== undefined
    ? undefined
    : "a day that exists and a time in UTC, as YYYY-MM-DDTHH:MM:SSZ, with at most 3 digits after a point";

/** One day less at both ends than a date has: in every zone, its moment in UTC has a year from 1000 to 9999 too. */
const [firstLocal, lastLocal] = ["1000-01-02", "9999-12-30"];

export const checkLocal = (value: unknown): string | undefined =>
  typeof value === "string" && isLocal(value) && value.slice(0, 10) >= firstLocal && value.slice(0, 10) <= lastLocal
    ? undefined
    : `a day that exists and a time, as YYYY-MM-DDTHH:MM:SS, from ${firstLocal} to ${lastLocal}`;

export const checkZone = (value: unknown): string | undefined =>
  typeof value === "string" && isZone(value) ? undefined : "the name of a time zone, such as Europe/Berlin";

/**
 * `Intl` also accepts "+02:00", which is no name, and `Temporal` a whole time such as "T12:00Z". With "PST" and other old
 * short names, only `Intl` works, and the value could not be saved.
 */
function isZone(text: string): boolean {
  if (!/^[A-Za-z]/.test(text)) {
    return false;
  }
  try {
    new Intl.DateTimeFormat("en", { timeZone: text });
    Temporal.Instant.fromEpochMilliseconds(0).toZonedDateTimeISO(text);
    return true;
  } catch {
    return false; // Their errors quote the text, so they go no further.
  }
}

/** Of a time that the clocks skip or have twice, the one that calendars take: later by the gap, or the first. */
export const momentIn = (local: string, zone: string): string =>
  new Date(Temporal.PlainDateTime.from(local).toZonedDateTime(zone).epochMilliseconds).toISOString();
