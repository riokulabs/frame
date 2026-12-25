// Locks rows in one order, so that two that want the same ones do not wait for each other (RFC 16 rules 33 and 34).
import type { Engine } from "../connect/connect.ts";
import { type Check, checkFor } from "./kept.ts";
import type { Session } from "./session.ts";

/** The text and the values of the statement that locks these rows and gives their IDs. */
export function lockStatement(
  { build, workspaceId }: Pick<Session, "build" | "workspaceId">,
  engine: Engine,
  table: string,
  ids: readonly string[],
  check: Check = checkFor(engine, "anew"),
) {
  const rows = build.selectFrom(table).select("id").where("workspace_id", "=", workspaceId).where("id", "in", ids);
  // The builder has no words for the rest. It comes after the check, which lets no name through that needs quoting.
  const { sql, parameters } = check(rows.orderBy("id"), workspaceId);
  return {
    // Without the index, MariaDB reads the whole of a small table, and waits for rows that are not in the list.
    sql: {
      postgres: () => `${sql} for no key update`,
      mariadb: () => `${sql.replace(` from \`${table}\``, (from) => `${from} force index (primary)`)} for update`,
    }[engine](),
    parameters,
  };
}
