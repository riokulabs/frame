// The names of indexes and keys (RFC 17 rules 18 and 19). The same content has the same name in every app.
import { createHash } from "node:crypto";

export type KeyKind = "pk" | "ix" | "uq" | "fk";

/** "ck" is a check, which no table has for long. The hash is made with the whole name of the table, so cutting it lets no two names clash. */
export function keyName(kind: KeyKind | "ck", table: string, columns: readonly string[]): string {
  const hash = createHash("sha256")
    .update(JSON.stringify([kind, table, ...columns]))
    .digest("hex");
  return `sys_${kind}_${table.slice(0, 40)}_${hash.slice(0, 10)}`;
}
