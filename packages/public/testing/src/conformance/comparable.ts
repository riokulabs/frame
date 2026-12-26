// Takes out of what a test wrote down everything that may differ between two runs, so that the rest can be compared (RFC 33
// rule 30).
import type { Json } from "@unpublished/contracts";
import { hashOf, plainForm } from "@unpublished/schema";
import { isTestId } from "../app/app.ts";
import type { StoredRow, StoredTable } from "../stored.ts";
import type { Written, WrittenCall } from "./record.ts";

/** One thing to compare. By `key` it is found in what another setup wrote down. */
export type Entry = { readonly key: string; readonly came: unknown } & (
  | { readonly asked: Omit<WrittenCall, "came">; readonly call: number }
  | { readonly table: Pick<StoredTable, "table" | "collection"> }
);

const anyId = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/** The IDs that the app made by chance, by the order in which they appear. */
class ChanceIds {
  readonly #known = new Map<string, number>();
  readonly name = (text: string): string =>
    text.replace(anyId, (id) => {
      if (isTestId(id)) {
        return id;
      }
      const number = this.#known.get(id) ?? this.#known.size + 1;
      this.#known.set(id, number);
      return `<id ${number}>`;
    });
  /** Gives no number to one that is new, so the order of the rows does not depend on chance. */
  readonly look = (text: string): string =>
    text.replace(anyId, (id) => (isTestId(id) ? id : `<id ${this.#known.get(id) ?? "?"}>`));
}

/** The running numbers of each record, by the name of the field, of its column and of its key in the history. */
type Ranks = ReadonlyMap<string, ReadonlyMap<string, { readonly value: unknown; readonly rank: string }>>;

/** A transaction that was repeated leaves a gap, so a number counts by its order in the workspace. */
function ranksIn(stored: readonly StoredTable[]): Ranks {
  const ranks = new Map<string, Map<string, { value: unknown; rank: string }>>();
  for (const { numbers, rows } of stored) {
    for (const { column, name, key } of numbers) {
      const numbered = rows
        .filter((row) => typeof row[column] === "number")
        .sort((a, b) => Number(a[column]) - Number(b[column]));
      for (const [index, row] of numbered.entries()) {
        const own = ranks.get(String(row["id"])) ?? new Map();
        ranks.set(String(row["id"]), own);
        for (const one of [column, name, key]) {
          own.set(one, { value: row[column], rank: `<number ${index + 1}>` });
        }
      }
    }
  }
  return ranks;
}

const byName = ([a]: [string, unknown], [b]: [string, unknown]) => Number(a > b) - Number(a < b);

function mapped(value: unknown, name: (text: string) => string, ranks: Ranks): unknown {
  if (typeof value === "string") {
    return name(value);
  }
  if (Array.isArray(value)) {
    return value.map((one) => mapped(one, name, ranks));
  }
  if (typeof value !== "object" || value === null) {
    return value;
  }
  const own = "id" in value ? ranks.get(String(value.id)) : undefined;
  return Object.fromEntries(
    // By their names, because one of the databases gives the parts of a JSON value in an order of its own.
    Object.entries(value)
      .sort(byName)
      .map(([key, one]) => {
        const number = own?.get(key);
        return [name(key), number !== undefined && number.value === one ? number.rank : mapped(one, name, ranks)];
      }),
  );
}

type Values = Readonly<Record<string, readonly [old: Json, now: Json, salt: Json]>>;
const changeOf = (row: StoredRow) => JSON.stringify([row["workspace_id"], row["record"], row["version"]]);

/** The salt is random, so a hash only says whether it fits the salt and the values of its own row. */
function withoutSalts(stored: readonly StoredTable[], ranks: Ranks): readonly StoredTable[] {
  const values = new Map(
    stored
      .filter(({ table }) => table === "sys_change_values")
      .flatMap(({ rows }) => rows.map((row) => [changeOf(row), row["values"] as Values] as const)),
  );
  const proof = (hash: unknown, change: Values[string] | undefined) => {
    if (hash === null || change === undefined) {
      return hash === null ? null : "without its values";
    }
    const [old, now, salt] = change;
    return hash === hashOf(plainForm([salt, old, now])) ? "right" : "wrong";
  };
  const ranked = (record: unknown, key: string, kept: unknown) => {
    const number = ranks.get(String(record))?.get(key);
    const isNumber = typeof kept === "object" && kept !== null && "value" in kept && kept.value === number?.value;
    return number !== undefined && isNumber ? { value: number.rank } : kept;
  };
  const change = (row: StoredRow, name: string, entry: (key: string, one: never) => unknown) => ({
    ...row,
    [name]: Object.fromEntries(Object.entries(row[name] ?? {}).map(([key, one]) => [key, entry(key, one as never)])),
  });
  return stored.map((one) => {
    if (one.table === "sys_change") {
      const rows = one.rows.map((row) =>
        change(row, "fields", (key, hash) => proof(hash, values.get(changeOf(row))?.[key])),
      );
      return { ...one, rows };
    }
    if (one.table === "sys_change_values") {
      const rows = one.rows.map((row) =>
        change(row, "values", (key, [old, now]: Values[string]) => [
          ranked(row["record"], key, old),
          ranked(row["record"], key, now),
        ]),
      );
      return { ...one, rows };
    }
    return one;
  });
}

/** The calls in their order, and then each table. */
export function comparable({ calls, stored }: Written): readonly Entry[] {
  const ids = new ChanceIds();
  const ranks = ranksIn(stored);
  const asked = calls.map(({ came, ...one }, index): Entry => {
    const sent = mapped(one.sent, ids.name, ranks);
    return {
      ...{ key: `call ${index + 1}`, call: index + 1, asked: { ...one, name: ids.name(one.name), sent } },
      came: mapped(came, ids.name, ranks),
    };
  });
  const tables = withoutSalts(stored, ranks).map(({ workspace, table, collection, rows }): Entry => {
    const sorted = rows
      .map((row) => ({ row, by: plainForm(mapped(row, ids.look, ranks) as Json) }))
      .sort((a, b) => Number(a.by > b.by) - Number(a.by < b.by));
    return {
      ...{ key: `${table} in ${ids.name(workspace)}`, table: { table, ...(collection && { collection }) } },
      came: sorted.map(({ row }) => mapped(row, ids.name, ranks)),
    };
  });
  return [...asked, ...tables];
}
