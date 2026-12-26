// Takes out of what a test wrote down everything that may differ between two runs, so that the rest can be compared (RFC 33
// rule 30).
import type { Json } from "@unpublished/contracts";
import { isInForm } from "@unpublished/data";
import { hashOf, plainForm } from "@unpublished/schema";
import { isTestId, startOfMarks } from "../app/app.ts";
import type { StoredRow, StoredTable } from "../stored.ts";
import type { Written, WrittenCall } from "./record.ts";

/** One thing to compare. By `key` it is found in what another setup wrote down. */
export type Entry = { readonly key: string; readonly came: unknown } & (
  | { readonly asked: Omit<WrittenCall, "came">; readonly call: number }
  | { readonly table: Pick<StoredTable, "table" | "collection"> }
);

/** What is made by chance: the word for it, how it looks in a text, and which of those are meant. */
const kinds = [
  { word: "secret", form: /[\w-]{111}/g, isMeant: isInForm },
  { word: "mark", form: new RegExp(`${startOfMarks}\\.[\\w-]+`, "g"), isMeant: () => true },
  {
    ...{ word: "id", form: /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g },
    isMeant: (id: string) => !isTestId(id),
  },
];

/**
 * The IDs that the app made by chance, the secrets of tokens and the marks of pages, each by the order in which it appears.
 * A mark comes back in what a test sends, so it has to be the same there.
 */
class MadeByChance {
  readonly #known = new Map<string, Map<string, number>>(kinds.map(({ word }) => [word, new Map()]));

  readonly name = (text: string): string =>
    this.#replaced(text, (one, known) => {
      const number = known.get(one) ?? known.size + 1;
      known.set(one, number);
      return number;
    });
  /** Gives no number to one that is new, so the order of the rows does not depend on chance. */
  readonly look = (text: string): string => this.#replaced(text, (one, known) => known.get(one) ?? "?");

  #replaced(text: string, numberOf: (one: string, known: Map<string, number>) => number | string): string {
    return kinds.reduce(
      (all, { word, form, isMeant }) =>
        all.replace(form, (one) =>
          isMeant(one) ? `<${word} ${numberOf(one, this.#known.get(word) ?? new Map())}>` : one,
        ),
      text,
    );
  }
}

interface Ranks {
  /** Of each record, by the name of the field, of its column and of its key in the history. */
  readonly ofRecord: ReadonlyMap<string, ReadonlyMap<string, { readonly value: unknown; readonly rank: string }>>;
  /** By the name of the field and the number. An answer can have it without the ID of its record. */
  readonly ofName: ReadonlyMap<string, ReadonlySet<string>>;
}
const named = (name: string, value: unknown) => JSON.stringify([name, value]);

/** A transaction that was repeated leaves a gap, so a number counts by its order in the workspace. */
function ranksIn(stored: readonly StoredTable[]): Ranks {
  const ofRecord = new Map<string, Map<string, { value: unknown; rank: string }>>();
  const ofName = new Map<string, Set<string>>();
  for (const { numbers, rows } of stored) {
    for (const { column, name, key } of numbers) {
      const numbered = rows
        .filter((row) => typeof row[column] === "number")
        .sort((a, b) => Number(a[column]) - Number(b[column]));
      for (const [index, row] of numbered.entries()) {
        const [id, value, rank] = [String(row["id"]), row[column], `<number ${index + 1}>`];
        const own = ofRecord.get(id) ?? new Map();
        ofRecord.set(id, own);
        for (const one of [column, name, key]) {
          own.set(one, { value, rank });
        }
        ofName.set(named(name, value), new Set([...(ofName.get(named(name, value)) ?? []), rank]));
      }
    }
  }
  return { ofRecord, ofName };
}

/** Without the ID of a record, only if it can be one number alone: two collections can have a field with this name. */
function rankOf({ ofRecord, ofName }: Ranks, holder: object, name: string, value: unknown): string | undefined {
  const own = "id" in holder ? ofRecord.get(String(holder.id)) : undefined;
  if (own !== undefined) {
    const number = own.get(name);
    return number?.value === value ? number?.rank : undefined;
  }
  const [rank, ...others] = ofName.get(named(name, value)) ?? [];
  return others.length === 0 ? rank : undefined;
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
  return Object.fromEntries(
    // By their names, because one of the databases gives the parts of a JSON value in an order of its own.
    Object.entries(value)
      .sort(byName)
      .map(([key, one]) => [name(key), rankOf(ranks, value, key, one) ?? mapped(one, name, ranks)]),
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
    const number = ranks.ofRecord.get(String(record))?.get(key);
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
  const ids = new MadeByChance();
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
