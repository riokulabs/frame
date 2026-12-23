// Writes the files that people review, such as the lock file and a migration (RFC 15 rules 8 to 12). The same value
// always gives the same text.

type Entry = readonly [name: string, value: unknown];

const sorted = (entries: readonly Entry[]): Entry[] => entries.toSorted(([a], [b]) => (a < b ? -1 : 1));

const quoted = (text: string): string =>
  `"${text
    .replace(/["\\]/g, "\\$&")
    .replace(/[^ -~]/g, (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`)}"`;

/** As JavaScript writes it. */
export function numberText(value: number): string {
  if (Number.isFinite(value)) {
    return String(value);
  }
  return value > 0 ? "1e999" : "-1e999"; // It was too large to be read. This is JSON, and is read as the same again.
}

function textOf(value: unknown, indent = ""): string {
  if (typeof value === "string") {
    return quoted(value);
  }
  if (typeof value === "number") {
    return numberText(value);
  }
  if (typeof value !== "object" || value === null) {
    return String(value);
  }
  const inner = `${indent}  `;
  const block = (open: string, lines: string[], close: string): string =>
    lines.length === 0 ? open + close : `${open}\n${inner}${lines.join(`,\n${inner}`)}\n${indent}${close}`;
  if (Array.isArray(value)) {
    return block(
      "[",
      value.map((entry) => textOf(entry, inner)),
      "]",
    );
  }
  const entries: Entry[] = value instanceof Map ? [...value] : sorted(Object.entries(value));
  return block(
    "{",
    entries.map(([name, entry]) => `${quoted(name)}: ${textOf(entry, inner)}`),
    "}",
  );
}

/**
 * Writes what JSON can hold. The names of an object are sorted. A map stands for an object whose names keep their order,
 * which a JavaScript object does not do for a name such as `10`.
 */
export const writeJson = (value: unknown): string => `${textOf(value)}\n`;
