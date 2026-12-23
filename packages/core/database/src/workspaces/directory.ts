// The list of all workspaces, as `control-plane` reaches it (RFC 35). No statement here knows a table of records (rule
// 5), and nobody can hand one in: these functions take values only (rule 39).
import { type DatabaseOptions, type Engine, openPool } from "../connect/connect.ts";
import { DatabaseError, fromDriver, inTransaction } from "../transaction/transaction.ts";

export interface DirectoryRow {
  readonly id: string;
  readonly name: string;
  /** Absent: the shared one. */
  readonly database?: string;
  readonly state: "provisioning" | "active";
  readonly epoch: number;
}

export interface Directory {
  /** Its own name, as the server gives it: the home of RFC 35 rule 34. */
  readonly home: string;
  find(by: { readonly id: string } | { readonly name: string }): Promise<DirectoryRow | undefined>;
  /** By ID. */
  list(): Promise<readonly DirectoryRow[]>;
  /** By name. */
  add(row: DirectoryRow): Promise<"added" | "there">;
  activate(id: string): Promise<void>;
  close(): Promise<void>;
}

const homes = {
  postgres: "SELECT pg_catalog.current_database() AS home",
  mariadb: "SELECT DATABASE() AS home",
};
const clocks = { postgres: "clock_timestamp()", mariadb: "UTC_TIMESTAMP(3)" };
const pageSize = 1000;

/** The words of one server. `database` is a word of its own on MariaDB. */
function statementsFor(engine: Engine) {
  const isPostgres = engine === "postgres";
  const place = (number: number) => (isPostgres ? `$${number}` : "?");
  const database = isPostgres ? '"database"' : "`database`";
  const select = `SELECT id, name, ${database}, state, epoch FROM sys_directory`;
  return {
    byId: `${select} WHERE id = ${place(1)}`,
    byName: `${select} WHERE name = ${place(1)}`,
    first: `${select} ORDER BY id LIMIT ${pageSize}`,
    after: `${select} WHERE id > ${place(1)} ORDER BY id LIMIT ${pageSize}`,
    add: `INSERT INTO sys_directory (id, name, ${database}, state, epoch, created_at)
      VALUES (${[1, 2, 3, 4, 5].map(place).join(", ")}, ${clocks[engine]})`,
    activate: `UPDATE sys_directory SET state = 'active' WHERE id = ${place(1)}`,
  };
}

function rowOf(row: Readonly<Record<string, unknown>>): DirectoryRow {
  const database = fromDriver("text", row.database);
  return {
    ...{ id: String(fromDriver("id", row.id)), name: String(fromDriver("text", row.name)) },
    ...(database === null ? {} : { database }),
    // Only "active" opens a workspace, so one that a later release adds is as good as closed here.
    state: fromDriver("text", row.state) as DirectoryRow["state"],
    epoch: Number(fromDriver("integer", row.epoch)),
  };
}

/** Of the database in which the list stands: that of the app, or the control database (rule 2). */
export async function openDirectory(options: DatabaseOptions): Promise<Directory> {
  const { engine } = options;
  const pool = await openPool(options);
  const ask = (kind: "read" | "transaction", text: string, values: readonly unknown[]) =>
    inTransaction(engine, pool, kind, (query, work) => work(() => query(text, values)));
  const statements = statementsFor(engine);

  const find: Directory["find"] = async (by) => {
    const { rows } = await ("id" in by
      ? ask("read", statements.byId, [by.id])
      : ask("read", statements.byName, [by.name]));
    return rows[0] === undefined ? undefined : rowOf(rows[0]);
  };
  try {
    const [server] = (await ask("read", homes[engine], [])).rows;
    return {
      home: String(fromDriver("text", server?.home)),
      find,
      async list() {
        const all: DirectoryRow[] = [];
        for (let last: DirectoryRow | undefined; ; last = all.at(-1)) {
          const { rows } = await (last === undefined
            ? ask("read", statements.first, [])
            : ask("read", statements.after, [last.id]));
          all.push(...rows.map(rowOf));
          if (rows.length < pageSize) {
            return all;
          }
        }
      },
      async add({ id, name, database, state, epoch }) {
        try {
          await ask("transaction", statements.add, [id, name, database ?? null, state, epoch]);
          return "added";
        } catch (error) {
          // It can also be the ID that is taken, and that is a mistake of the caller.
          const isTaken = error instanceof DatabaseError && error.code === "database.unique";
          if (isTaken && (await find({ name })) !== undefined) {
            return "there";
          }
          throw error;
        }
      },
      async activate(id) {
        const { count } = await ask("transaction", statements.activate, [id]);
        if (count === 0) {
          throw new TypeError("No workspace in the list has this ID.");
        }
      },
      close: () => pool.close(),
    };
  } catch (error) {
    await pool.close();
    throw error;
  }
}
