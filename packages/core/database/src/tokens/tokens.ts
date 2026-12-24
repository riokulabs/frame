// The one key for the seals of all tokens of an app (RFC 39 rule 2). It stands beside the directory.
import { randomBytes } from "node:crypto";
import { type Connection, type Database, type Engine, poolOf } from "../connect/connect.ts";
import { quoted, tokenKeyTable } from "../tables/tables.ts";
import { DatabaseError, inTransaction } from "../transaction/transaction.ts";

export { type FoundToken, findToken } from "./look-up.ts";

const keyBytes = 32;
const unlessThere = { postgres: "ON CONFLICT DO NOTHING", mariadb: "ON DUPLICATE KEY UPDATE one = one" };

/** One that is there stays: with another one, every token of the app would end. Its value stands in no statement. */
export async function makeTokenKey(query: Connection["query"], engine: Engine): Promise<void> {
  const place = engine === "postgres" ? "$1" : "?";
  await query(
    `INSERT INTO ${tokenKeyTable} (one, ${quoted(engine, "key")}) VALUES (1, ${place}) ${unlessThere[engine]}`,
    [randomBytes(keyBytes).toString("base64url")],
  );
}

/** What the servers say when a table is not there. */
const noTable: ReadonlySet<unknown> = new Set(["42P01", 1146]);

/** As it is written there. `undefined`: this database has none yet. `database` is that of the directory. */
export async function tokenKeyOf(database: Database): Promise<string | undefined> {
  const { engine } = database;
  const text = `SELECT ${quoted(engine, "key")} AS key_text FROM ${tokenKeyTable} WHERE one = 1`;
  try {
    const { rows } = await inTransaction(engine, poolOf(database), "read", (query, work) =>
      work(() => query(text, [])),
    );
    return rows[0] === undefined ? undefined : String(rows[0].key_text);
  } catch (error) {
    if (error instanceof DatabaseError && noTable.has(error.cause?.code)) {
      return undefined;
    }
    throw error;
  }
}
