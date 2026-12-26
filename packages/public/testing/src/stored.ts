// What a workspace has stored, read from every table that somebody asks for.
import type { Database, Table } from "@unpublished/database";
import type { Model } from "@unpublished/schema";

export type StoredRow = Readonly<Record<string, unknown>>;
/** By the name of the table, and then by the key of the row. */
export type Stored = ReadonlyMap<string, ReadonlyMap<string, StoredRow>>;

const column = "workspace_id";

/** Those with rows of a workspace. */
export const tablesOfWorkspaces = (tables: readonly Table[]) =>
  tables.filter(({ columns }) => columns.some(({ name }) => name === column));

/** How many of them `storedIn` uses at the same moment. It is asked around every request, and a server far away is slow. */
export const connections = 4;

/** What two databases have to agree on, for one table in one workspace. */
export interface StoredTable {
  readonly workspace: string;
  readonly table: string;
  /** Of a collection. Absent for a table of the history. */
  readonly collection?: { readonly owner: string; readonly name: string };
  /** The fields with a running number, by the column, the name and `owner.id`, as the history has it. */
  readonly numbers: readonly { readonly column: string; readonly name: string; readonly key: string }[];
  readonly rows: readonly StoredRow[];
}

const ofHistory = ["sys_commit", "sys_change", "sys_change_values", "sys_change_large"];

type ComparedTable = Pick<StoredTable, "collection" | "numbers"> & { readonly table: Table };

/** The collections with their links, and the history. */
export function comparedTables(model: Pick<Model, "collections">, tables: readonly Table[]): readonly ComparedTable[] {
  return tables.flatMap((table): ComparedTable[] => {
    if (ofHistory.includes(table.name)) {
      return [{ table, numbers: [] }];
    }
    const { owner, id } = table.collection;
    const found = model.collections.find((one) => one.owner === owner && one.id === id);
    if (found === undefined || table.folds !== undefined) {
      return [];
    }
    const numbers = found.fields
      .filter(({ type }) => type === "number")
      .flatMap((field) => {
        const own = table.columns.find((one) => one.field?.owner === field.owner && one.field.id === field.id);
        return own === undefined ? [] : [{ column: own.name, name: field.name, key: `${field.owner}.${field.id}` }];
      });
    return [{ table, collection: { owner, name: found.name }, numbers }];
  });
}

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
    const stored: [table: string, rows: ReadonlyMap<string, StoredRow>][] = [];
    for (const { name, columns, keys } of tables) {
      const shape = Object.fromEntries(columns.map((one) => [one.name, one.form]));
      const found: readonly StoredRow[] = await rows(
        build.selectFrom(name).select(Object.keys(shape)).where(column, "=", workspaceId),
        shape,
      );
      const own = keys.find(({ kind }) => kind === "pk")?.columns ?? Object.keys(shape);
      stored.push([name, new Map(found.map((row) => [JSON.stringify(own.map((one) => row[one])), row]))]);
    }
    return stored;
  });
