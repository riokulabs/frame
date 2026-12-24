// Splits the files of test:db, so that CI can run them on several machines at once.

/** `part` is such as `2/3`: the second of three. Without it, all files. Neighbors go to different parts: they often take equally long. */
export function filesOf(files: readonly string[], part: string | undefined): string[] {
  if (part === undefined) {
    return [...files];
  }
  const [, number, count] = /^([1-9])\/([1-9])$/u.exec(part) ?? [];
  if (number === undefined || Number(number) > Number(count)) {
    throw new Error(
      `DATABASE_PART is "${part}". Write which part of how many, such as 2/3, or leave it out for all files.`,
    );
  }
  return files.toSorted().filter((_, index) => index % Number(count) === Number(number) - 1);
}
