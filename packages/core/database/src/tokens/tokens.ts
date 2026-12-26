// The keys for the seals of all tokens of an app (RFC 39 rule 2). They stand beside the directory.
import { randomBytes, randomUUIDv7 } from "node:crypto";
import { type AppPool, type Connection, type Database, type Engine, type Pool, poolOf } from "../connect/connect.ts";
import { quoted, tokenKeyTable } from "../tables/tables.ts";
import {
  DatabaseError,
  inTransaction,
  type TokenKeyRow,
  tokenKeyStatements,
  tokenKeysFrom,
  unavailable,
} from "../transaction/transaction.ts";

export { type FoundToken, findToken } from "./look-up.ts";
export { type EndOfOldKeys, mayNotWrite, type NewTokenKey, openTokenKeys, type TokenKeyTable } from "./new-key.ts";

const keyBytes = 32;
/** Only into an empty table. */
const first = {
  postgres: `INSERT INTO ${tokenKeyTable} (id, ${quoted("postgres", "key")}, made_at)
    SELECT CAST($1 AS uuid), CAST($2 AS varchar), clock_timestamp() WHERE NOT EXISTS (SELECT 1 FROM ${tokenKeyTable})`,
  mariadb: `INSERT INTO ${tokenKeyTable} (id, ${quoted("mariadb", "key")}, made_at)
    SELECT ?, ?, UTC_TIMESTAMP(3) FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM ${tokenKeyTable})`,
};

/** The first one. With another one in its place, every token of the app would end. Its value stands in no statement. */
export async function makeTokenKey(query: Connection["query"], engine: Engine): Promise<void> {
  await query(first[engine], [randomUUIDv7(), randomBytes(keyBytes).toString("base64url")]);
}

/** What the servers say when a table is not there. */
const noTable: ReadonlySet<unknown> = new Set(["42P01", 1146]);
const longestMs = 10_000;

/** For the signs of life: it also works while every place of the pool is taken. */
const besideOf = (pool: AppPool): Pool => ({
  close: pool.close,
  async use(run) {
    const giveUp = new AbortController();
    const limit = setTimeout(() => giveUp.abort(unavailable()), longestMs).unref();
    return pool.useBeside(run, giveUp.signal).finally(() => clearTimeout(limit));
  },
});

/**
 * Those that count now, the newest first. None: this database has no key yet. `database` is that of the directory. While
 * the app starts, `isFirst` asks over the connection that is open already.
 */
export async function tokenKeysOf(database: Database, isFirst: boolean): Promise<readonly TokenKeyRow[]> {
  const { engine } = database;
  const pool = poolOf(database);
  try {
    const answer = await inTransaction(engine, isFirst ? pool : besideOf(pool), "read", (query, work) =>
      work(() => query(tokenKeyStatements[engine], [])),
    );
    return tokenKeysFrom(answer);
  } catch (error) {
    if (error instanceof DatabaseError && noTable.has(error.cause?.code)) {
      return [];
    }
    throw error;
  }
}
