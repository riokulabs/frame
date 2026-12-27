// Splits the files of test:db, so that CI can run them on several machines at once.
import { secondsOf, usualSeconds } from "./seconds.ts";

/**
 * `part` is such as `2/3`: the second of three. Without it, all files. The longest file comes first, and each goes to the
 * part that has the least to do so far. Every machine works that out by itself, so the order of `files` must not count.
 */
export function filesOf(
  files: readonly string[],
  part: string | undefined,
  seconds: Readonly<Record<string, number>> = secondsOf,
  /** What the first part has to do besides. */
  secondsOfFirst = 0,
): string[] {
  if (part === undefined) {
    return [...files];
  }
  const [, number, count] = /^([1-9]\d?)\/([1-9]\d?)$/u.exec(part) ?? [];
  if (number === undefined || Number(number) > Number(count)) {
    throw new Error(
      `DATABASE_PART is "${part}". Write which part of how many, such as 2/3, or leave it out for all files.`,
    );
  }
  const lengthOf = (file: string) => seconds[file] ?? usualSeconds;
  const parts = Array.from({ length: Number(count) }, (_, index) => ({
    files: [] as string[],
    seconds: index === 0 ? secondsOfFirst : 0,
  }));
  for (const file of files.toSorted().toSorted((one, other) => lengthOf(other) - lengthOf(one))) {
    const shortest = parts.reduce((least, one) => (one.seconds < least.seconds ? one : least));
    shortest.files.push(file);
    shortest.seconds += lengthOf(file);
  }
  return (parts[Number(number) - 1]?.files ?? []).sort();
}
