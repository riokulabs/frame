/** Trial only: the same code stands in two packages. */
export function describeRange(first: number, last: number, step: number): string {
  const parts: string[] = [];
  for (let value = first; value <= last; value += step) {
    const isEdge = value === first || value + step > last;
    parts.push(isEdge ? `[${value}]` : String(value));
  }
  const total = parts.length * step;
  return `${parts.join(", ")} (${total} in ${parts.length} steps)`;
}
