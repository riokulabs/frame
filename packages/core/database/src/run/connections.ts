// How many connections all running processes of an app may open together, and how many the database allows.
import type { Engine } from "../connect/connect.ts";
import type { ServerAccess } from "./fits.ts";
import { readAsApp } from "./journal.ts";

export interface ConnectionsFound {
  /** Of all processes that gave a sign within the last minute. */
  readonly together: number;
  readonly allowed: number;
}

// A limit of 0 or below is none. Every account may read these.
const limits: Readonly<Record<Engine, string>> = {
  postgres: `SELECT CAST(current_setting('max_connections') AS bigint)
      - CAST(current_setting('superuser_reserved_connections') AS bigint)
      - CAST(coalesce(current_setting('reserved_connections', true), '0') AS bigint) AS of_server,
    (SELECT datconnlimit FROM pg_catalog.pg_database WHERE datname = current_database()) AS of_database,
    (SELECT rolconnlimit FROM pg_catalog.pg_roles WHERE rolname = current_user) AS of_account`,
  mariadb: `SELECT @@GLOBAL.max_connections AS of_server, 0 AS of_database, @@SESSION.max_user_connections AS of_account`,
};
const sums: Readonly<Record<Engine, string>> = {
  postgres: "SELECT sum(connections) AS n FROM sys_process WHERE seen_at > clock_timestamp() - interval '60 seconds'",
  mariadb: "SELECT SUM(connections) AS n FROM sys_process WHERE seen_at > UTC_TIMESTAMP(3) - INTERVAL 60 SECOND",
};

export const connectionsOn = ({ pool, engine }: ServerAccess): Promise<ConnectionsFound> =>
  readAsApp(pool, engine, async (query) => {
    const [limit = {}] = (await query(limits[engine], [])).rows;
    const [sum] = (await query(sums[engine], [])).rows;
    const allowed = [limit["of_server"], limit["of_database"], limit["of_account"]]
      .map(Number)
      .filter((one) => one > 0);
    return { together: Number(sum?.["n"] ?? 0), allowed: Math.min(...allowed) };
  });
