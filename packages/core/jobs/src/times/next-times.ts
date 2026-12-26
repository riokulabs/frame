/// <reference lib="esnext.temporal" />
// When work at fixed times is due next. It gets the moment to count from, so it needs no clock.
import type { AtTime, Interval, Times } from "./read-times.ts";

const minuteMs = 60_000;

/** A day in UTC has no change of the clocks, and the count of milliseconds begins at midnight. */
function nextOfInterval({ minutes }: Interval, after: number, count: number): number[] {
  const step = minutes * minuteMs;
  const first = (Math.floor(after / step) + 1) * step;
  return Array.from({ length: count }, (_, index) => first + index * step);
}

function nextOnDays({ at, fits }: AtTime, zone: string, after: number, count: number): number[] {
  const found = new Set<number>();
  // From the day before: where a whole day was left out, its time falls on the next one.
  let day = Temporal.Instant.fromEpochMilliseconds(after).toZonedDateTimeISO(zone).toPlainDate().subtract({ days: 1 });
  while (found.size < count) {
    if (fits(day)) {
      // "compatible": a time that the clocks jump over is later by as much, and of one that comes twice it is the first.
      const moment = day.toPlainDateTime(at).toZonedDateTime(zone, { disambiguation: "compatible" }).epochMilliseconds;
      if (moment > after) {
        found.add(moment);
      }
    }
    day = day.add({ days: 1 });
  }
  return [...found];
}

/** The first `count` moments after `after`, all in milliseconds since 1970. One that two texts give is there once. */
export function nextTimes({ zone, each }: Times, after: number, count: number): readonly number[] {
  const all = each.flatMap((one) =>
    "minutes" in one ? nextOfInterval(one, after, count) : nextOnDays(one, zone, after, count),
  );
  return [...new Set(all)].sort((one, other) => one - other).slice(0, count);
}
