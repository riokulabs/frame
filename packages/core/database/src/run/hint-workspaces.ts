// Tells PostgreSQL to count on about 100 rows for a workspace that it does not look up (RFC 17 rules 28 and 29). Without it, every
// index that begins with the workspace looks as good to it as the whole key, as long as there are few rows in each.
import type { Engine } from "../connect/connect.ts";
import { quoted } from "../tables/tables.ts";
import type { Query } from "./journal.ts";

/** Of 100 rows, one is of another workspace. */
export const workspaceHint = -0.01;

/**
 * Of the schema of the app: each table, and each part of one, whose primary key begins with the workspace and that does not have the
 * hint. A table that is split has two: one for itself, and one for all of its parts together. One of another account, such as a table for
 * reports, is not ours to change, and would stop every run.
 */
const without = `SELECT c.relname AS name, c.relkind = 'p' AS split
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
  JOIN pg_index i ON i.indrelid = c.oid AND i.indisprimary
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = i.indkey[0] AND a.attname = 'workspace_id'
  WHERE c.relkind IN ('r', 'p') AND pg_has_role(c.relowner, 'USAGE') AND NOT coalesce(a.attoptions, '{}') @> ARRAY['n_distinct=${workspaceHint}']
  ORDER BY c.relname`;

export interface WithoutHint {
  readonly name: string;
  readonly isSplit: boolean;
}

export async function tablesWithoutHint(query: Query, engine: Engine): Promise<readonly WithoutHint[]> {
  if (engine === "mariadb") {
    return []; // It looks into the index itself.
  }
  const { rows } = await query(without, []);
  return rows.map(({ name, split }) => ({ name: String(name), isSplit: split === true }));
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
