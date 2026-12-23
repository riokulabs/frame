// Transactions and their statements (RFC 16): what the rest of the package may use from this folder. From connect/ it
// takes only types, because connect/ needs this file: no circle.
import { checkValue } from "@unpublished/schema";
import type { Connection, Engine, Line, Pool } from "../connect/connect.ts";
import { DatabaseError } from "./errors.ts";
import { repeat, runOnce, type Transaction, type Work } from "./repeat.ts";
import { makeSession, type Session } from "./session.ts";

export { forbiddenPart } from "./allowed.ts";
export { DatabaseError, type Refusal, refused, unavailable } from "./errors.ts";
export { tryAgain, type Work } from "./repeat.ts";
export type { Row, Session, Shape } from "./session.ts";
export { checkedStatement } from "./tied.ts";
export { maximumValues } from "./to-sql.ts";
export { fromDriver, stored } from "./values.ts";

/** The two ways to reach records. Both name one workspace (rule 9). */
export interface Calls {
  read<T>(workspaceId: string, run: (session: Session) => Promise<T>): Promise<T>;
  transaction<T>(workspaceId: string, run: (session: Session) => Promise<T>): Promise<T>;
}

// Each time and not once for a connection, because a program between app and server may share it with others (rule 42).
// On PostgreSQL they end with the transaction. The schema stands before the function, because the path is not ours yet.
const settings = {
  postgres:
    "SELECT pg_catalog.set_config('search_path', 'public', true), pg_catalog.set_config('TimeZone', 'UTC', true), " +
    "pg_catalog.set_config('DateStyle', 'ISO', true), pg_catalog.set_config('extra_float_digits', '1', true), " +
    "pg_catalog.set_config('client_encoding', 'UTF8', true)",
  mariadb:
    "SET NAMES utf8mb4, time_zone = '+00:00', foreign_key_checks = 1, sql_select_limit = 18446744073709551615, " +
    "sql_mode = 'STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION,NO_ZERO_DATE,NO_ZERO_IN_DATE'",
};

// READ COMMITTED each time, because MariaDB has another level, and a server can be set to any (rules 14 and 15).
const beginnings = {
  postgres: {
    read: ["BEGIN ISOLATION LEVEL READ COMMITTED READ ONLY", settings.postgres],
    transaction: ["BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE", settings.postgres],
  },
  mariadb: {
    read: [settings.mariadb, "SET TRANSACTION ISOLATION LEVEL READ COMMITTED", "START TRANSACTION READ ONLY"],
    transaction: [settings.mariadb, "SET TRANSACTION ISOLATION LEVEL READ COMMITTED", "START TRANSACTION READ WRITE"],
  },
};

export function callsOf(engine: Engine, pool: Pool): Calls {
  const call =
    (kind: keyof Calls): Calls["read"] =>
    (workspaceId, run) =>
      inWorkspace(engine, pool, kind, workspaceId, (query, work) => run(makeSession(engine, workspaceId, query, work)));
  return { read: call("read"), transaction: call("transaction") };
}

/**
 * Each transaction of a workspace begins here. Inside this package only: nothing here looks for the workspace in a
 * statement, so whoever calls it writes that into each one.
 */
export async function inWorkspace<T>(
  engine: Engine,
  pool: Pool,
  kind: keyof Calls,
  workspaceId: string,
  run: (query: Line["query"], work: Work) => Promise<T>,
): Promise<T> {
  if (!checkValue({ type: "id" }, workspaceId).ok) {
    throw new DatabaseError(
      "workspace.missing",
      "No workspace was named, or not by its ID. Run this code for a request, a job or an event.",
    );
  }
  return inTransaction(engine, pool, kind, run);
}

/**
 * One transaction, begun again after a conflict. Inside this package only: nothing here looks for the workspace in a
 * statement, so whoever calls it does that, or reaches only tables that belong to none.
 */
export const inTransaction = <T>(
  engine: Engine,
  pool: Pool,
  kind: keyof Calls,
  run: (query: Line["query"], work: Work) => Promise<T>,
): Promise<T> =>
  repeat(() =>
    pool.use(async (connection) => {
      const transaction = await begin(connection, beginnings[engine][kind]);
      return runOnce(transaction, (work) => run(transaction.query, work));
    }),
  );

async function begin(connection: Connection, statements: readonly string[]): Promise<Transaction> {
  let hasEnded = false;
  const end = async (text: string) => {
    hasEnded = true;
    await connection.query(text, []);
  };
  try {
    for (const statement of statements) {
      await connection.query(statement, []);
    }
  } catch (error) {
    connection.breakOff();
    throw error;
  }
  return {
    async query(text, values) {
      // The connection may belong to the next caller by now.
      if (hasEnded) {
        throw new TypeError("This session was used after its function ended. Wait for each statement in the function.");
      }
      return connection.query(text, values);
    },
    commit: () => end("COMMIT"),
    undo: async () => {
      try {
        await end("ROLLBACK");
      } catch {
        connection.breakOff();
      }
    },
  };
}
