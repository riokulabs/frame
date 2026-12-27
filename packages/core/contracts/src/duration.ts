// A length of time in words, as an author writes it.

/** Such as "1 hour" or "90 seconds". With another number than 1 there is an "s". */
export type Duration = `${number} ${"second" | "minute" | "hour" | "day"}${"" | "s"}`;

/** How far a moment is from now, such as "7 days" or, for the past, "-7 days". Here a week is a length too. */
export type SignedDuration = Duration | `${number} ${"week"}${"" | "s"}`;

type Unit = "second" | "minute" | "hour" | "day" | "week";
const secondsIn: Readonly<Record<Unit, number>> = { second: 1, minute: 60, hour: 3_600, day: 86_400, week: 604_800 };

/** In seconds, or nothing for whatever is no such text. */
export const secondsOf = (value: unknown): number | undefined => lengthIn(value, ["second", "minute", "hour", "day"]);

/** The same with a "-" in front for the past, and only in these units. */
export function signedSecondsOf(value: unknown, units: readonly Unit[]): number | undefined {
  const isPast = typeof value === "string" && value.startsWith("-");
  const seconds = lengthIn(isPast ? value.slice(1) : value, units);
  return isPast && seconds !== undefined ? -seconds : seconds;
}

function lengthIn(value: unknown, units: readonly Unit[]): number | undefined {
  const found = typeof value === "string" && /^([1-9]\d{0,8}) ([a-z]+?)(s?)$/.exec(value);
  if (!found) {
    return undefined;
  }
  const [count, unit] = [Number(found[1]), units.find((one) => one === found[2])];
  return unit === undefined || (count === 1) === (found[3] === "s") ? undefined : count * secondsIn[unit];
}
