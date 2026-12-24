// Spaces around a value in a header.

/**
 * Takes away spaces and tabs at both ends, and nothing else. `trim` would make `__Host-s` out of a name with another
 * space ahead, and a browser lets any neighbouring host set that one. A pattern for the end would try again at each space
 * inside, and the time for that grows with the square of their number.
 */
export function withoutSpaces(text: string): string {
  const isSpace = (index: number) => text[index] === " " || text[index] === "\t";
  let [start, end] = [0, text.length];
  while (start < end && isSpace(start)) {
    start += 1;
  }
  while (end > start && isSpace(end - 1)) {
    end -= 1;
  }
  return text.slice(start, end);
}
