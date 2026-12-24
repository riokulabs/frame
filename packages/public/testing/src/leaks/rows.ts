// What a workspace has stored, in every table, to see whether somebody else changed it (RFC 33 rules 39 and 44).
import { isDeepStrictEqual } from "node:util";
import type { Database, Table } from "@unpublished/database";

type Row = Readonly<Record<string, unknown>>;
/** By the name of the table, and then by the key of the row. */
export type Stored = ReadonlyMap<string, ReadonlyMap<string, Row>>;

const column = "workspace_id";

/** Those with rows of a workspace. */
export const tablesOfWorkspaces = (tables: readonly Table[]) =>
  tables.filter(({ columns }) => columns.some(({ name }) => name === column));

/** How many of them `storedIn` uses at the same moment. It is asked around every request, and a server far away is slow. */
export const connections = 4;

/** Nothing else may change the rows meanwhile, because each part is read for itself. */
export async function storedIn(database: Database, tables: readonly Table[], workspaceId: string): Promise<Stored> {
  const parts = Array.from({ length: connections }, (_, part) =>
    tables.filter((_table, index) => index % connections === part),
  );
  const read = await Promise.all(parts.map((part) => readFrom(database, part, workspaceId)));
  return new Map(read.flat());
}

const readFrom = (database: Database, tables: readonly Table[], workspaceId: string) =>
  database.read(workspaceId, async ({ build, rows }) => {
    const stored: [table: string, rows: ReadonlyMap<string, Row>][] = [];
    for (const { name, columns, keys } of tables) {
      const shape = Object.fromEntries(columns.map((one) => [one.name, one.form]));
      const found: readonly Row[] = await rows(
        build.selectFrom(name).select(Object.keys(shape)).where(column, "=", workspaceId),
        shape,
      );
      const own = keys.find(({ kind }) => kind === "pk")?.columns ?? Object.keys(shape);
      stored.push([name, new Map(found.map((row) => [JSON.stringify(own.map((one) => row[one])), row]))]);
    }
    return stored;
  });

/** Where it differs: the table, and the field if the row was there before and still is. No ID and no value. */
export function changedPlaces(before: Stored, after: Stored): readonly string[] {
  const places = new Set<string>();
  for (const [table, rows] of after) {
    const earlier = before.get(table) ?? new Map<string, Row>();
    if ([...earlier.keys()].some((key) => !rows.has(key))) {
      places.add(table);
    }
    for (const [key, row] of rows) {
      const was = earlier.get(key);
      if (was === undefined) {
        places.add(table);
        continue;
      }
      for (const field of Object.keys(row).filter((name) => !isDeepStrictEqual(row[name], was[name]))) {
        places.add(`${table}.${field}`);
      }
    }
  }
  return [...places].sort();
}
