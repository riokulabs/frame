// The list of all workspaces, as `control-plane` reaches it (RFC 35). No statement here knows a table of records (rule
// 5), and nobody can hand one in: these functions take values only (rule 39).
import {
  type Answer,
  type Database,
  type DatabaseOptions,
  type Engine,
  openPool,
  type Pool,
  poolOf,
} from "../connect/connect.ts";
import { tableOf } from "../jobs/jobs.ts";
import { addRowsOf, type ScheduleTimes } from "../schedules/schedules.ts";
import { DatabaseError, fromDriver, inTransaction } from "../transaction/transaction.ts";

export interface DirectoryRow {
  readonly id: string;
  readonly name: string;
  /** Absent: the shared one. */
  readonly database?: string;
  /** The server that it lies on. Absent: the main one, which is the only one yet. */
  readonly placement?: string;
  readonly state: "provisioning" | "active";
  readonly epoch: number;
}

export interface Directory {
  /** Its own name, as the server gives it: the home of RFC 35 rule 34. */
  readonly home: string;
  find(by: { readonly id: string } | { readonly name: string }): Promise<DirectoryRow | undefined>;
  /** By ID. */
  list(): Promise<readonly DirectoryRow[]>;
  /** By name. On the main server. */
  add(row: Omit<DirectoryRow, "placement">): Promise<"added" | "there">;
  /**
   * The one workspace of this database with its local row, both or neither. `elsewhere`: there are local rows, but the list
   * does not have this name, so nothing was added (rule 10).
   */
  addOnly(row: Pick<DirectoryRow, "id" | "name">, times?: ScheduleTimes): Promise<"added" | "there" | "elsewhere">;
  activate(id: string): Promise<void>;
  close(): Promise<void>;
}

const homes = {
  postgres: "SELECT pg_catalog.current_database() AS home",
  mariadb: "SELECT DATABASE() AS home",
};
const clocks = { postgres: "clock_timestamp()", mariadb: "UTC_TIMESTAMP(3)" };
const pageSize = 1000;
/** Takes back what the transaction did. */
class Elsewhere extends Error {}

/** The words of one server. `database` is a word of its own on MariaDB. */
function statementsFor(engine: Engine) {
  const isPostgres = engine === "postgres";
  const place = (number: number) => (isPostgres ? `$${number}` : "?");
  const database = isPostgres ? '"database"' : "`database`";
  const select = `SELECT id, name, ${database}, placement, state, epoch FROM sys_directory`;
  return {
    byId: `${select} WHERE id = ${place(1)}`,
    byName: `${select} WHERE name = ${place(1)}`,
    first: `${select} ORDER BY id LIMIT ${pageSize}`,
    after: `${select} WHERE id > ${place(1)} ORDER BY id LIMIT ${pageSize}`,
    add: `INSERT INTO sys_directory (id, name, ${database}, state, epoch, created_at)
      VALUES (${[1, 2, 3, 4, 5].map(place).join(", ")}, ${clocks[engine]})`,
    anyLocal: "SELECT workspace_id FROM sys_workspace LIMIT 1",
    gone: "SELECT one FROM sys_directory_home",
    addLocal: `INSERT INTO sys_workspace (workspace_id, state, epoch) VALUES (${[1, 2, 3].map(place).join(", ")})`,
    activate: `UPDATE sys_directory SET state = 'active' WHERE id = ${place(1)}`,
  };
}

function rowOf(row: Readonly<Record<string, unknown>>): DirectoryRow {
  const database = fromDriver("text", row.database);
  const placement = fromDriver("text", row.placement);
  return {
    ...{ id: String(fromDriver("id", row.id)), name: String(fromDriver("text", row.name)) },
    ...(database === null ? {} : { database }),
    ...(placement === null ? {} : { placement }),
    // Only "active" opens a workspace, so one that a later release adds is as good as closed here.
    state: fromDriver("text", row.state) as DirectoryRow["state"],
    epoch: Number(fromDriver("integer", row.epoch)),
  };
}

type Ask = (kind: "read" | "transaction", text: string, values: readonly unknown[]) => Promise<Answer>;
const askOn =
  (engine: Engine, pool: Pool): Ask =>
  (kind, text, values) =>
    inTransaction(engine, pool, kind, (query, work) => work(() => query(text, values)));

const findWith =
  (ask: Ask, { byId, byName }: ReturnType<typeof statementsFor>): Directory["find"] =>
  async (by) => {
    const { rows } = await ("id" in by ? ask("read", byId, [by.id]) : ask("read", byName, [by.name]));
    return rows[0] === undefined ? undefined : rowOf(rows[0]);
  };
async function homeOf(ask: Ask, engine: Engine): Promise<string> {
  const [server] = (await ask("read", homes[engine], [])).rows;
  return String(fromDriver("text", server?.home));
}

/** To look something up in the list, over the connections of a database that is open. */
export async function directoryOn(database: Database): Promise<Pick<Directory, "home" | "find">> {
  const { engine } = database;
  const ask = askOn(engine, poolOf(database));
  return { home: await homeOf(ask, engine), find: findWith(ask, statementsFor(engine)) };
}

/** Of the database in which the list stands: that of the app, or the control database (rule 2). */
export async function openDirectory(options: DatabaseOptions): Promise<Directory> {
  const { engine } = options;
  const pool = await openPool(options);
  const ask = askOn(engine, pool);
  const statements = statementsFor(engine);
  const find = findWith(ask, statements);
  const thereOr = async (error: unknown, name: string): Promise<"there"> => {
    // It can also be the ID that is taken, and that is a mistake of the caller.
    const isTaken = error instanceof DatabaseError && error.code === "database.unique";
    if (isTaken && (await find({ name })) !== undefined) {
      return "there";
    }
    throw error;
  };
  try {
    return {
      home: await homeOf(ask, engine),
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
          return thereOr(error, name);
        }
      },
      async addOnly({ id, name }, times) {
        const [state, epoch] = ["active", 1];
        try {
          await inTransaction(engine, pool, "transaction", async (query, work) => {
            const send = (text: string, values: readonly unknown[]) => work(() => query(text, values));
            // First: others who add the same name wait here until this one has ended. So a local row that is seen after it
            // is not theirs. It also waits for a move to many companies, which leaves a row that says where the list went.
            await send(statements.add, [id, name, null, state, epoch]);
            for (const sign of [statements.anyLocal, statements.gone]) {
              if ((await send(sign, [])).rows.length > 0) {
                throw new Elsewhere();
              }
            }
            await send(statements.addLocal, [id, state, epoch]);
            if (times !== undefined) {
              await addRowsOf(tableOf(engine, query, work), id, times);
            }
          });
          return "added";
        } catch (error) {
          return error instanceof Elsewhere ? "elsewhere" : thereOr(error, name);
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
