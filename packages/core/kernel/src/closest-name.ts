// The known name that was most likely meant by a wrong one (RFC 9 rule 16, RFC 10 rule 18, RFC 20 rule 53).

/** How many letters have to be added, taken away or replaced. */
function lettersBetween(from: string, to: string): number {
  const others = [...to];
  let row = Array.from({ length: others.length + 1 }, (_, index) => index);
  for (const [line, letter] of [...from].entries()) {
    const next = [line + 1];
    for (const [index, other] of others.entries()) {
      const replaced = (row[index] ?? 0) + (letter === other ? 0 : 1);
      next.push(Math.min(replaced, (row[index + 1] ?? 0) + 1, (next[index] ?? 0) + 1));
    }
    row = next;
  }
  return row.at(-1) ?? 0;
}

/** Of several that are equally close, the first one, comparing with `<`. */
export function closestName(name: string, known: Iterable<string>, mostLetters = 2): string | undefined {
  let closest: { name: string; letters: number } | undefined;
  for (const other of known) {
    // A character has two units at most. Without this, a very long name would take long.
    if (name.length > 2 * (other.length + mostLetters)) {
      continue;
    }
    const letters = lettersBetween(name, other);
    const isCloser =
      closest === undefined || letters < closest.letters || (letters === closest.letters && other < closest.name);
    if (letters <= mostLetters && isCloser) {
      closest = { name: other, letters };
    }
  }
  return closest?.name;
}
