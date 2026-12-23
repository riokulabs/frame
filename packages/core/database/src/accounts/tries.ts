// Counting tries, such as those to sign in (RFC 52 rules 1, 3 and 6). What a limit is, `control-plane` knows.
import { randomUUIDv7 } from "node:crypto";
import { type Database, type Engine, poolOf } from "../connect/connect.ts";
import { type Calls, inTransaction } from "../transaction/transaction.ts";
import { onBoth } from "./send.ts";

/**
 * Each one is saved for itself, so that others at the same moment see it. The time is that of the database. A database
 * that is away is an error, and never "no tries".
 */
export interface Tries {
  /** How many about this have not ended. `about` shows nobody what it is about (rule 5). */
  countTries(about: string): Promise<number>;
  /** Gives the ID. */
  addTry(about: string, seconds: number): Promise<string>;
  removeTry(id: string): Promise<void>;
  /** Removes at most so many that have ended, the oldest first, and says how many. */
  removeEndedTries(most: number): Promise<number>;
}

type Statement = Readonly<Record<Engine, string>>;
const count: Statement = {
  postgres: "SELECT count(*) AS tries FROM sys_try WHERE about = $1 AND ends_at > now()",
  mariadb: "SELECT count(*) AS tries FROM sys_try WHERE about = ? AND ends_at > UTC_TIMESTAMP(3)",
};
const add: Statement = {
  postgres: "INSERT INTO sys_try (id, about, ends_at) VALUES ($1, $2, now() + $3 * interval '1 second')",
  mariadb: "INSERT INTO sys_try (id, about, ends_at) VALUES (?, ?, UTC_TIMESTAMP(3) + INTERVAL ? SECOND)",
};
const remove = onBoth("DELETE FROM sys_try WHERE id = ?");
// PostgreSQL has no LIMIT here. To skip what another process removes, it would need the right to change a row.
const removeEnded: Statement = {
  postgres: "DELETE FROM sys_try WHERE id IN (SELECT id FROM sys_try WHERE ends_at <= now() ORDER BY ends_at LIMIT $1)",
  mariadb: "DELETE FROM sys_try WHERE ends_at <= UTC_TIMESTAMP(3) ORDER BY ends_at LIMIT ?",
};

/** `database` is that of the directory (RFC 35 rule 2). */
export function triesOf(database: Database): Tries {
  const pool = poolOf(database);
  const { engine } = database;
  const send = (kind: keyof Calls, statement: Statement, values: readonly (string | number)[]) =>
    inTransaction(engine, pool, kind, (query, work) => work(() => query(statement[engine], values)));
  return {
    async countTries(about) {
      const { rows } = await send("read", count, [about]);
      return Number(rows[0]?.tries);
    },
    async addTry(about, seconds) {
      const id = randomUUIDv7();
      await send("transaction", add, [id, about, seconds]);
      return id;
    },
    async removeTry(id) {
      await send("transaction", remove, [id]);
    },
    removeEndedTries: async (most) => (await send("transaction", removeEnded, [most])).count,
  };
}
