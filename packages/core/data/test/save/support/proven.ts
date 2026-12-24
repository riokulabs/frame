// The history as a test compares it: each hash is worked out again, and the salts are taken out.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

type Row = Readonly<Record<string, unknown>>;
type Saved = readonly [{ readonly value: unknown }, { readonly value: unknown }, string];
interface Proven extends Row {
  readonly values?: Readonly<Record<string, readonly [unknown, unknown]>>;
}

/** The names of an object in the order of the alphabet, as RFC 13 rule 31 has them. */
const plain = (value: unknown): string =>
  JSON.stringify(value, (_, one) =>
    typeof one === "object" && one !== null && !Array.isArray(one)
      ? Object.fromEntries(Object.entries(one).toSorted(([a], [b]) => (a < b ? -1 : 1)))
      : one,
  );

const names = ["workspace_id", "record", "version"];
/** Fails if a hash does not fit its value. Those that have no value any more are passed over. */
export function provenChanges(all: Readonly<Record<string, readonly unknown[]>>): Proven[] {
  const kept = (all.sys_change_values ?? []) as Row[];
  const changes = (all.sys_change ?? []) as Row[];
  return changes
    .map(({ fields, ...row }) => {
      const own = kept.find((one) => names.every((name) => one[name] === row[name]));
      if (own === undefined) {
        return { ...row, fields };
      }
      const pairs = Object.entries(own.values as Record<string, Saved>).map(([name, saved]) => {
        const [old, now, salt] = saved;
        assert.match(salt, /^[0-9a-f]{32}$/);
        const hash = createHash("sha256").update(plain([salt, old, now]));
        assert.equal((fields as Row)[name], `sha256:${hash.digest("hex")}`, name);
        return [name, [old.value, now.value]];
      });
      return { ...row, at: own.at, values: Object.fromEntries(pairs) };
    })
    .toSorted((a, b) => (order(a) < order(b) ? -1 : 1));
}
const order = ({ record, version }: Row) => `${record} ${String(version).padStart(9, "0")}`;

/** All tables, with the entries of the history in place of their two. */
export function provenIn({ sys_change, sys_change_values, ...rest }: Readonly<Record<string, readonly unknown[]>>) {
  const changes = provenChanges({ sys_change: sys_change ?? [], sys_change_values: sys_change_values ?? [] });
  return { ...rest, ...(changes.length === 0 ? {} : { changes }) } as Record<string, readonly unknown[]> & {
    changes?: Proven[];
  };
}
