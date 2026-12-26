// A length of time in words, as an author writes it.

/** Such as "1 hour" or "90 seconds". With another number than 1 there is an "s". */
export type Duration = `${number} ${"second" | "minute" | "hour" | "day"}${"" | "s"}`;

const secondsIn: Readonly<Record<string, number>> = { second: 1, minute: 60, hour: 3_600, day: 86_400 };

/** In seconds, or nothing for whatever is no such text. */
export function secondsOf(value: unknown): number | undefined {
  const found = typeof value === "string" && /^([1-9]\d{0,8}) (second|minute|hour|day)(s?)$/.exec(value);
  if (!found) {
    return undefined;
  }
  const [count, unit = ""] = [Number(found[1]), found[2]];
  const each = secondsIn[unit];
  return each === undefined || (count === 1) === (found[3] === "s") ? undefined : count * each;
}
