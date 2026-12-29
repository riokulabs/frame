// Locks rows in one order, so that two that want the same ones do not wait for each other (RFC 16 rules 33 and 34).
import type { AliasedExpression, Expression, SqlBool } from "kysely";
import type { Engine } from "../connect/connect.ts";
import { asKept, type Check, checkFor, isKept } from "./kept.ts";
import type { Session } from "./session.ts";

/** For the lock of one row. A row that does not fit is not locked, and nobody waits for it but on PostgreSQL without a version. */
export interface LockIf {
  /** About the row, and by the name of its table. */
  readonly fits: Expression<SqlBool>;
  /** One more value, which stands beside the row. */
  readonly beside: AliasedExpression<unknown, string>;
}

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
  {
    version,
    isWhole = false,
    only,
  }: { readonly version?: number | undefined; readonly isWhole?: boolean; readonly only?: LockIf | undefined } = {},
) {
  const all = build.selectFrom(table).where("workspace_id", "=", workspaceId);
  const rows = (version === undefined ? all.where("id", "in", ids) : withVersion(all, ids, version)).orderBy("id");
  // The builder has no words for the rest. It comes after the check, which lets no name through that needs quoting.
  const some = only === undefined ? rows : rows.where(only.fits);
  const whole = () => (only === undefined ? some.selectAll() : some.selectAll().select(only.beside));
  const checked = check(isWhole ? whole() : some.select("id"), workspaceId);
  const { sql, parameters } = checked;
  const end = version === undefined ? "" : " skip locked";
  const locking = {
    // Without the index, MariaDB reads the whole of a small table, and waits for rows that are not in the list.
    sql: {
      postgres: () => `${sql} for no key update${end}`,
      mariadb: () => `${byKey(sql, table)} for update${end}`,
    }[engine](),
    parameters,
  };
  return isKept(checked) ? asKept(locking) : locking;
}

/** What stands beside the row can ask the same table, and comes before it. So the last one is the table that is locked. */
function byKey(sql: string, table: string): string {
  const from = ` from \`${table}\``;
  const end = sql.lastIndexOf(from) + from.length;
  return `${sql.slice(0, end)} force index (primary)${sql.slice(end)}`;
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
