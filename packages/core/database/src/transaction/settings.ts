// What each statement of a running app relies on (RFC 16 rules 27, 28, 42, 80 and 85). One list serves a transaction, which gives
// these settings each time, and a connection that nobody shares, on which they stay (RFC 81 rules 2 and 3).
import type { Engine } from "../connect/connect.ts";
import { usualMs } from "./sharing.ts";

// The limits of time: for a row that somebody else has, for a transaction in which nothing is sent, so that a process that stands
// still lets go of its locks, and for a statement. MariaDB counts in seconds.
const inPostgres = (statementMs: number) => ({
  // Without `pg_temp` at its end, PostgreSQL looks there first, and reads a temporary table of somebody else in place of ours.
  search_path: "public, pg_temp",
  ...{ TimeZone: "UTC", DateStyle: "ISO, MDY", extra_float_digits: "1", client_encoding: "UTF8" },
  ...{ lock_timeout: "3000", idle_in_transaction_session_timeout: "10000" },
  // A list would else get one plan for a small and for a huge workspace.
  plan_cache_mode: "force_custom_plan",
  statement_timeout: String(statementMs),
});
/**
 * In a transaction that writes, only statements by a whole key have a name, and one plan is right for each of them. It can have been
 * made while the table was small, and reading all of it would stay when it has grown. So the server takes an index wherever there is one.
 * Where there is none, it still reads the whole table, but expects a cost at which it would compile the statement first.
 */
export const plansOfWrites = { plan_cache_mode: "auto", enable_seqscan: "off", jit: "off" };
const inMariadb = (statementMs: number) => ({
  ...{ time_zone: "'+00:00'", foreign_key_checks: "1", sql_select_limit: "18446744073709551615" },
  sql_mode: "'STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION,NO_ZERO_DATE,NO_ZERO_IN_DATE'",
  ...{ innodb_lock_wait_timeout: "3", idle_transaction_timeout: "10", max_statement_time: String(statementMs / 1000) },
  // The roles of somebody come as one list. No list is as long, and one that MariaDB had cut could look whole.
  group_concat_max_len: "16777216",
});

// The schema stands before the function, because the path is not ours yet.
const setInPostgres = (all: Readonly<Record<string, string>>, isLocal: boolean) =>
  `SELECT ${Object.entries(all)
    .map(([name, value]) => `pg_catalog.set_config('${name}', '${value}', ${isLocal})`)
    .join(", ")}`;
const setInMariadb = (all: Readonly<Record<string, string>>) =>
  `SET NAMES utf8mb4, ${Object.entries(all)
    .map(([name, value]) => `${name} = ${value}`)
    .join(", ")}`;

/** For one transaction. On MariaDB they stay until the connection is cleaned. */
export const settingsFor: Readonly<Record<Engine, (statementMs: number, more?: Record<string, string>) => string>> = {
  postgres: (statementMs, more = {}) => setInPostgres({ ...inPostgres(statementMs), ...more }, true),
  mariadb: (statementMs, more = {}) => setInMariadb({ ...inMariadb(statementMs), ...more }),
};

/**
 * What stays: also the isolation of what reads. On PostgreSQL, that it may keep a plan: outside of a transaction, only what goes by a
 * whole key has a name. On MariaDB, that a statement alone is saved at once and may write.
 */
const staying = {
  postgres: { ...inPostgres(usualMs), plan_cache_mode: "auto", default_transaction_isolation: "repeatable read" },
  mariadb: {
    ...inMariadb(usualMs),
    ...{ transaction_isolation: "'REPEATABLE-READ'", transaction_read_only: "0", autocommit: "1" },
  },
};
/** A test changes each of them. */
export const staysOf = (engine: Engine): readonly string[] => Object.keys(staying[engine]);
export const settingsThatStay: Readonly<Record<Engine, string>> = {
  postgres: setInPostgres(staying.postgres, false),
  mariadb: setInMariadb(staying.mariadb),
};

const isSwitch: ReadonlySet<string> = new Set(["foreign_key_checks", "transaction_read_only", "autocommit"]);

/**
 * All of them as the server has them now, with the account and the number of the connection. A text, so that one comparison says
 * whether something is not as it was. Each function names its schema: the path may be the one that is wrong.
 */
export const proofOfSettings: Readonly<Record<Engine, string>> = {
  postgres: `pg_catalog.concat_ws('|', ${Object.keys(staying.postgres)
    .map((name) => `pg_catalog.current_setting('${name}')`)
    .join(", ")}, current_user, pg_catalog.pg_backend_pid())`,
  // Without `+ 0`, MariaDB can say 0 for one that is on.
  mariadb: `CONCAT_WS('|', ${[
    ...Object.keys(staying.mariadb),
    "character_set_client",
    "character_set_results",
    "collation_connection",
  ]
    .map((name) => (isSwitch.has(name) ? `@@session.${name} + 0` : `@@session.${name}`))
    .join(", ")}, CURRENT_USER(), CONNECTION_ID())`,
};

/** What the server calls this connection now. */
export const numberOf: Readonly<Record<Engine, string>> = {
  postgres: "pg_catalog.pg_backend_pid()",
  mariadb: "CONNECTION_ID()",
};
/** When a connection opens, there are 4 bytes for the number, and that of MariaDB can become larger. */
export const asNumber = (value: unknown): number => Number(BigInt.asUintN(32, BigInt(String(value))));
