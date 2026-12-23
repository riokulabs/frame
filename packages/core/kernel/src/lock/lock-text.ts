// The text of a lock file (RFC 15 rules 2 to 12). The same app always gives the same text.
import type { AppConfig, Resolution } from "@unpublished/contracts";

export interface PluginToLock {
  /** The name of its package. */
  name: string;
  version: string | null;
  manifest: Readonly<Record<string, unknown>>;
}

type Entry = readonly [name: string, value: unknown];

const sorted = (entries: readonly Entry[]): Entry[] => entries.toSorted(([a], [b]) => (a < b ? -1 : 1));

const quoted = (text: string): string =>
  `"${text
    .replace(/["\\]/g, "\\$&")
    .replace(/[^ -~]/g, (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`)}"`;

export function numberText(value: number): string {
  if (Number.isFinite(value)) {
    return String(value);
  }
  return value > 0 ? "1e999" : "-1e999"; // It was too large to be read. This is JSON, and is read as the same again.
}

/** A map keeps its order, which an object does not do for a name such as `10`. The names of an object are sorted. */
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

/** `plugins` is sorted by name already, and so are the capabilities of a resolution. */
export function lockText(
  { providers = {} }: AppConfig,
  { capabilities }: Resolution,
  plugins: readonly PluginToLock[],
): string {
  const settled = capabilities.map(({ name, provider, version }): Entry => {
    const chosen = Object.hasOwn(providers, name);
    return [name, new Map<string, unknown>(Object.entries({ provider, version, chosen }))];
  });
  const enabled = plugins.map(({ name, version, manifest }): Entry => {
    return [name, new Map<string, unknown>(Object.entries({ version, manifest }))];
  });
  const file = new Map<string, unknown>([
    ["format", 1],
    ["capabilities", new Map(settled)],
    ["plugins", new Map(enabled)],
  ]);
  return `${textOf(file)}\n`;
}
