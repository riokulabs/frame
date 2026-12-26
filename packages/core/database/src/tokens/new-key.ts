// A new key for the seals of tokens, while the app runs. Only the account for migrations may write it.
import { randomBytes, randomUUIDv7 } from "node:crypto";
import { onBoth } from "../accounts/accounts.ts";
import { type DatabaseOptions, type Engine, openPool } from "../connect/connect.ts";
import { quoted, tokenKeyTable } from "../tables/tables.ts";
import { type Calls, DatabaseError, fromDriver, inTransaction } from "../transaction/transaction.ts";

/** `later`: once no token that was made with it can count any more. */
export type EndOfOldKeys = "later" | "now";
export interface NewTokenKey {
  readonly id: string;
  /** From then on, new tokens get it. */
  readonly sealsAt: string;
  /** Of the older ones, the last that ends. */
  readonly oldEndsAt: string;
}
export interface TokenKeyTable {
  /** Those of all workspaces that still count. */
  countTokens(): Promise<number>;
  /** Nothing, if the app has no key yet: `migrate expand` makes the first one. */
  add(oldEnds: EndOfOldKeys): Promise<NewTokenKey | undefined>;
  close(): Promise<void>;
}

type Statement = Readonly<Record<Engine, string>>;
type Words = { readonly now: string; readonly key: string; readonly plus: (time: string, seconds: number) => string };
const words: Readonly<Record<Engine, Words>> = {
  postgres: {
    ...{ now: "clock_timestamp()", key: quoted("postgres", "key") },
    plus: (time, seconds) => `${time} + interval '${seconds} seconds'`,
  },
  mariadb: {
    ...{ now: "UTC_TIMESTAMP(3)", key: quoted("mariadb", "key") },
    plus: (time, seconds) => `${time} + INTERVAL ${seconds} SECOND`,
  },
};
const statement = (text: (words: Words) => string): Statement => ({
  postgres: onBoth(text(words.postgres)).postgres,
  mariadb: onBoth(text(words.mariadb)).mariadb,
});

/** A token counts for 365 days at most, and a secret that was replaced for 7 more. One is to spare. */
const longestTokenSeconds = 373 * 86_400;
/** Until then, not every server has read the new one. */
const readBySeconds = 60;
const keyBytes = 32;

/**
 * The table does not say with which key a secret was made, but the times do: it was the newest that every server had read by
 * then, or the first one. A token whose key has ended has stopped already. The keys can stand in another database than the
 * tokens, so their times come along as values.
 */
const countWith = (engine: Engine, keys: number): string => {
  const { now, plus } = words[engine];
  const moment = engine === "postgres" ? "timestamptz" : "datetime(3)";
  const times = Array.from(
    { length: keys },
    () => `SELECT CAST(? AS ${moment}) AS made_at, CAST(? AS ${moment}) AS ends_at`,
  );
  const readBy = plus("s.made_at", -readBySeconds);
  const text = `WITH token_keys AS (${times.join(" UNION ALL ")})
    SELECT count(*) AS tokens FROM sys_token t WHERE t.stopped_at IS NULL AND t.ends_at > ${now}
    AND EXISTS (SELECT 1 FROM sys_token_secret s, token_keys k
      WHERE s.workspace_id = t.workspace_id AND s.token_id = t.id AND (s.ends_at IS NULL OR s.ends_at > ${now})
        AND (k.ends_at IS NULL OR k.ends_at > ${now})
        AND (k.made_at <= ${readBy} OR NOT EXISTS (SELECT 1 FROM token_keys a WHERE a.made_at < k.made_at))
        AND NOT EXISTS (SELECT 1 FROM token_keys b WHERE b.made_at > k.made_at AND b.made_at <= ${readBy}))`;
  return onBoth(text)[engine];
};
const times = statement(() => `SELECT made_at, ends_at FROM ${tokenKeyTable}`);
/** So that of two at the same moment, the second one sees the key of the first and gives it an end too. */
const lock = statement(() => `SELECT id FROM ${tokenKeyTable} FOR UPDATE`);
const add = statement(({ now, key }) => `INSERT INTO ${tokenKeyTable} (id, ${key}, made_at) VALUES (?, ?, ${now})`);
/** An end that is there already is not moved, or a key could go on for ever. */
const end: Readonly<Record<EndOfOldKeys, Statement>> = {
  later: statement(
    ({ now, plus }) =>
      `UPDATE ${tokenKeyTable} SET ends_at = ${plus(now, longestTokenSeconds)} WHERE id <> ? AND ends_at IS NULL`,
  ),
  now: statement(
    ({ now }) => `UPDATE ${tokenKeyTable} SET ends_at = ${now} WHERE id <> ? AND (ends_at IS NULL OR ends_at > ${now})`,
  ),
};
const read = statement(
  ({ plus }) => `SELECT ${plus("k.made_at", readBySeconds)} AS seals_at,
    (SELECT max(o.ends_at) FROM ${tokenKeyTable} o WHERE o.id <> k.id) AS old_ends_at FROM ${tokenKeyTable} k WHERE k.id = ?`,
);

const notAllowed: ReadonlySet<unknown> = new Set(["42501", 1142, 1143]);
/** The account of the app can read the keys, and nothing more. */
export const mayNotWrite = (error: unknown): boolean =>
  error instanceof DatabaseError && notAllowed.has(error.cause?.code);

/** With the account for migrations. `options` name the database with the list of companies, and `records` that of the tokens. */
export async function openTokenKeys(options: DatabaseOptions, records = options): Promise<TokenKeyTable> {
  const { engine } = options;
  const pool = await openPool({ ...options, max: 1 });
  type Send = (one: Statement, values: readonly string[]) => Promise<readonly Readonly<Record<string, unknown>>[]>;
  const within = <T>(kind: keyof Calls, run: (send: Send) => Promise<T>) =>
    inTransaction(engine, pool, kind, (query, work) =>
      run((one, values) => work(async () => (await query(one[engine], values)).rows)),
    );
  return {
    async countTokens() {
      const keys = await within("read", (send) => send(times, []));
      if (keys.length === 0) {
        return 0;
      }
      const values = keys.flatMap((key) => [key["made_at"], key["ends_at"]]);
      const other = await openPool({ ...records, max: 1 });
      try {
        const { rows } = await inTransaction(engine, other, "read", (query, work) =>
          work(() => query(countWith(engine, keys.length), values)),
        );
        return Number(rows[0]?.["tokens"]);
      } finally {
        await other.close();
      }
    },
    add: (oldEnds) =>
      within("transaction", async (send) => {
        if ((await send(lock, [])).length === 0) {
          return undefined;
        }
        const id = randomUUIDv7();
        await send(add, [id, randomBytes(keyBytes).toString("base64url")]);
        await send(end[oldEnds], [id]);
        const [row] = await send(read, [id]);
        const time = (name: string) => String(fromDriver("datetime", row?.[name]));
        return { id, sealsAt: time("seals_at"), oldEndsAt: time("old_ends_at") };
      }),
    close: () => pool.close(),
  };
}
