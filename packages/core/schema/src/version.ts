// One version of all schema files, with a hash that depends on their content alone (RFC 13 rules 30 to 32).
import { createHash } from "node:crypto";
import type { Json } from "@unpublished/contracts";
import type { SchemaProblem } from "./problem.ts";

export interface SchemaVersion {
  readonly hash: string;
  readonly files: readonly { readonly file: string; readonly content: Json }[];
}

export type ReadOutcome =
  | { readonly ok: true; readonly version: SchemaVersion }
  | { readonly ok: false; readonly problems: readonly SchemaProblem[] };

/** Where the schema of an app or a plugin is kept. `readSchema` is the one for files. */
export interface SchemaSource {
  read(): Promise<ReadOutcome>;
}

/** JSON without spaces, with the keys of each object in order: the same content gives the same text (rule 32). */
export function plainForm(value: Json): string {
  if (Array.isArray(value)) {
    return `[${value.map(plainForm).join(",")}]`;
  }
  if (typeof value !== "object" || value === null) {
    return JSON.stringify(value);
  }
  // sort() compares as "<" does.
  const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1));
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${plainForm(entry)}`).join(",")}}`;
}

export const hashOf = (plain: string): string => `sha256:${createHash("sha256").update(plain).digest("hex")}`;

/** Freezes the value and everything in it. */
export function frozen<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    Object.values(value).forEach(frozen);
    Object.freeze(value);
  }
  return value;
}

/** Takes over `files`: nobody can change them afterwards. */
export function versionOf(files: SchemaVersion["files"]): SchemaVersion {
  const contents = files.map(({ content }) => plainForm(content)).sort();
  return frozen({ hash: hashOf(`[${contents.join(",")}]`), files });
}
