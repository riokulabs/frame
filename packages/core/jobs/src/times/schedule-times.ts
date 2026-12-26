/// <reference lib="esnext.temporal" />
// The times of a schedule as one text, which the database keeps beside its next time, and what the database asks of it.
import type { ScheduleTimes } from "@unpublished/database";
import { nextTimes } from "./next-times.ts";
import { readTimes, type Times } from "./read-times.ts";

/** The same times in another order are the same text. */
export function textOf(times: string | readonly string[], zone = "UTC"): string {
  return JSON.stringify({ times: [times].flat().toSorted(), zone });
}

const known = new Map<string, Times>();

function timesIn(says: string): Times {
  const found = known.get(says);
  if (found !== undefined) {
    return found;
  }
  const { times, zone } = JSON.parse(says) as { readonly times: unknown; readonly zone: unknown };
  const read = readTimes(times, zone);
  if (!read.ok) {
    throw new TypeError("The times of a schedule were saved in a way that this release does not know.");
  }
  known.set(says, read.times);
  return read.times;
}

/** A day has so many times at most that one schedule can name, and one more. */
const mostOfOneDay = 25;

export const scheduleTimes: ScheduleTimes = {
  after: (says, moment, count) => nextTimes(timesIn(says), moment, count),
  firstAfter(says, moment, latest) {
    const times = timesIn(says);
    if (latest === undefined) {
      return first(nextTimes(times, moment, 1));
    }
    const dateOf = (one: number) =>
      Temporal.Instant.fromEpochMilliseconds(one).toZonedDateTimeISO(times.zone).toPlainDate();
    const only = (isInterval: boolean): Times => ({
      ...times,
      each: times.each.filter((one) => "minutes" in one === isInterval),
    });
    const [intervals, days] = [only(true), only(false)];
    const before = dateOf(latest);
    return Math.min(
      ...(intervals.each.length > 0 ? nextTimes(intervals, moment, 1) : []),
      ...(days.each.length > 0
        ? nextTimes(days, moment, mostOfOneDay)
            .filter((one) => Temporal.PlainDate.compare(dateOf(one), before) > 0)
            .slice(0, 1)
        : []),
    );
  },
};

const first = ([one = Number.NaN]: readonly number[]) => one;

/** The next times in the zone of the schedule, as somebody writes them, such as "2026-12-27 08:00". */
export function nextOf(says: string, after: number, count: number): { readonly zone: string; readonly next: string[] } {
  const times = timesIn(says);
  const next = nextTimes(times, after, count).map((moment) => {
    const local = Temporal.Instant.fromEpochMilliseconds(moment).toZonedDateTimeISO(times.zone).toPlainDateTime();
    return local.toString({ smallestUnit: "minute" }).replace("T", " ");
  });
  return { zone: times.zone, next };
}
