// Tells PostgreSQL to count on about 100 rows for a workspace that it does not look up (RFC 17 rules 28 and 29). Without it, every
// index that begins with the workspace looks as good to it as the whole key, as long as there are few rows in each.
import type { Engine } from "../connect/connect.ts";
import { quoted } from "../tables/tables.ts";
import type { Query } from "./journal.ts";

/** Of 100 rows, one is of another workspace. */
export const workspaceHint = -0.01;

/**
 * Of the schema of the app: each table, and each part of one, whose primary key begins with the workspace and that has no hint. A value
 * that the operator has set stays. A table that is split has two: one for itself, and one for all of its parts together. PostgreSQL would
 * refuse to change one of another account, and that would stop every run.
 */
const without = `SELECT c.relname AS name, c.relkind = 'p' AS split, coalesce(whole.relname, c.relname) AS made
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
  JOIN pg_index i ON i.indrelid = c.oid AND i.indisprimary
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = i.indkey[0] AND a.attname = 'workspace_id'
  LEFT JOIN pg_inherits part ON part.inhrelid = c.oid
  LEFT JOIN pg_class whole ON whole.oid = part.inhparent
  WHERE c.relkind IN ('r', 'p') AND pg_has_role(c.relowner, 'USAGE')
    AND NOT EXISTS (SELECT 1 FROM unnest(a.attoptions) o WHERE o LIKE 'n_distinct=%')
  ORDER BY c.relname`;

export interface WithoutHint {
  readonly name: string;
  readonly isSplit: boolean;
}

/** `made` has the names of our tables. Somebody can keep others beside them, such as one for reports, and those stay as they are. */
export async function tablesWithoutHint(
  query: Query,
  engine: Engine,
  made: ReadonlySet<string>,
): Promise<readonly WithoutHint[]> {
  if (engine === "mariadb") {
    return []; // It looks into the index itself.
  }
  const { rows } = await query(without, []);
  return rows
    .filter((row) => made.has(String(row["made"])))
    .map(({ name, split }) => ({ name: String(name), isSplit: split === true }));
}

/**
 * It counts from the next look of the server on, so that comes with it, in one message: a run that is cut off has done both or neither.
 * Neither keeps anybody from reading or writing.
 */
export async function hintWorkspaces(query: Query, { name, isSplit }: WithoutHint): Promise<void> {
  const table = quoted("postgres", name);
  const options = [`n_distinct = ${workspaceHint}`, ...(isSplit ? [`n_distinct_inherited = ${workspaceHint}`] : [])];
  await query(
    `ALTER TABLE ${table} ALTER COLUMN workspace_id SET (${options.join(", ")}); ANALYZE ${table} (workspace_id)`,
    [],
  );
}
