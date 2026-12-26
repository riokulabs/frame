// Cuts rows with long texts into several statements, because a server takes no statement of any length.

/** In characters. MariaDB takes 16 MB in one statement, and a character is 4 bytes at most. */
const mostText = 1_000_000;

/** Each group fits into one statement. A row that is too long for that is alone in its group. */
export function inGroups<Row>(rows: readonly Row[], textOf: (row: Row) => unknown): readonly (readonly Row[])[] {
  const groups: Row[][] = [];
  let left = 0;
  for (const row of rows) {
    const length = JSON.stringify(textOf(row)).length;
    const last = groups.at(-1);
    if (last === undefined || length > left) {
      groups.push([row]);
      left = mostText - length;
    } else {
      last.push(row);
      left -= length;
    }
  }
  return groups;
}
