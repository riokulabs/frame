// Locks rows in one order, so that two that want the same ones do not wait for each other (RFC 16 rules 33 and 34).
import type { Engine } from "../connect/connect.ts";
import { asKept, type Check, checkFor, isKept } from "./kept.ts";
import type { Session } from "./session.ts";

/**
 * The text and the values of the statement that locks these rows. It gives their IDs, or with `isWhole` all of their own columns, as they
 * are after the wait. With `version`, it never waits.
 */
export function lockStatement(
  { build, workspaceId }: Pick<Session, "build" | "workspaceId">,
  engine: Engine,
  table: string,
  ids: readonly string[],
  check: Check = checkFor(engine, "anew"),
  { version, isWhole = false }: { readonly version?: number | undefined; readonly isWhole?: boolean } = {},
) {
  const all = build.selectFrom(table).where("workspace_id", "=", workspaceId);
  const rows = (version === undefined ? all.where("id", "in", ids) : withVersion(all, ids, version)).orderBy("id");
  // The builder has no words for the rest. It comes after the check, which lets no name through that needs quoting.
  const checked = check(isWhole ? rows.selectAll() : rows.select("id"), workspaceId);
  const { sql, parameters } = checked;
  const end = version === undefined ? "" : " skip locked";
  const locking = {
    // Without the index, MariaDB reads the whole of a small table, and waits for rows that are not in the list.
    sql: {
      postgres: () => `${sql} for no key update${end}`,
      mariadb: () => `${sql.replace(` from \`${table}\``, (from) => `${from} force index (primary)`)} for update${end}`,
    }[engine](),
    parameters,
  };
  return isKept(checked) ? asKept(locking) : locking;
}

/**
 * Only the row with this version. MariaDB lets go of a row that does not fit only if it was found as a range, and not by its
 * whole key. Somebody who waited would hold it on PostgreSQL too, although it does not fit any more.
 */
function withVersion<Query extends { where(column: string, operator: ">=" | "<=" | "=", value: unknown): Query }>(
  rows: Query,
  [id, ...others]: readonly string[],
  version: number,
): Query {
  if (id === undefined || others.length > 0) {
    throw new TypeError("A lock that asks for a version is for one row.");
  }
  return rows.where("id", ">=", id).where("id", "<=", id).where("version", "=", version);
}
