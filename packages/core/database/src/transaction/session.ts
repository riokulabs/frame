// What the function of a call gets: a builder of statements, and the ways to run one (RFC 16, rules 13, 30 to 33,
// 37, 38 and 40).
import {
  type Compilable,
  Kysely,
  MysqlAdapter,
  MysqlIntrospector,
  MysqlQueryCompiler,
  type OrderByItemBuilder,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
} from "kysely";
import type { Answer, Engine, Forms, Line } from "../connect/connect.ts";
import { lockStatement } from "./lock.ts";
import type { Work } from "./repeat.ts";
import { checkedStatement } from "./tied.ts";
import { fromDriver } from "./values.ts";

/** The form of each column that a statement gives. */
export type Shape = Readonly<Record<string, keyof Forms>>;
export type Row<S extends Shape> = { readonly [K in keyof S]: Forms[S[K]] | null };

export interface Session {
  readonly workspaceId: string;
  readonly build: Kysely<Record<string, Record<string, unknown>>>;
  /**
   * For `orderBy`: this direction, with empty values as the lowest ones on both servers. PostgreSQL has to be told, and uses
   * the index of a field only for a list that says it (RFC 17 rule 16).
   */
  emptyLowest(descending: boolean): (order: OrderByItemBuilder) => OrderByItemBuilder;
  rows<const S extends Shape>(query: Compilable<unknown>, shape: S): Promise<readonly Row<S>[]>;
  /** Gives the number of rows that the condition found. */
  run(query: Compilable<unknown>): Promise<number>;
  /**
   * Locks the rows with these IDs in one table of the workspace, in the order of their IDs, and gives those that exist.
   * Call it before you add a record that points to one of them (rule 35).
   */
  lock(table: string, ids: readonly string[]): Promise<readonly string[]>;
}

/** `query` has to be that of a transaction, and `work` sees whatever fails here (rule 16). */
export function makeSession(engine: Engine, workspaceId: string, query: Line["query"], work: Work): Session {
  // The check stands outside `work` and throws at once. What is refused there never reached the server, so it is no failed
  // statement: whoever catches it can go on, and when nobody does, the function throws and all is undone.
  const send = <A>({ sql, parameters }: ReturnType<typeof checkedStatement>, take: (answer: Answer) => A) =>
    work(async () => take(await query(sql, parameters)));
  const checked = (statement: Compilable<unknown>) => checkedStatement(statement, engine, workspaceId);
  const own = { workspaceId, build: builderFor(engine) };
  return {
    ...own,
    emptyLowest: (descending) => (order) => {
      const directed = descending ? order.desc() : order.asc();
      // MariaDB has no words for it, and always does it.
      return engine === "mariadb" ? directed : descending ? directed.nullsLast() : directed.nullsFirst();
    },
    rows: (statement, shape) => send(checked(statement), (answer) => rowsOf(answer, shape)),
    run: (statement) => send(checked(statement), ({ count }) => count),
    lock: (table, ids) =>
      ids.length === 0
        ? Promise.resolve([])
        : send(lockStatement(own, engine, table, ids), (answer) =>
            rowsOf(answer, { id: "id" }).map(({ id }) => String(id)),
          ),
  };
}

function rowsOf<S extends Shape>({ rows, columns }: Answer, shape: S): readonly Row<S>[] {
  const refuse = (problem: string): never => {
    throw new TypeError(`${problem}. Give "rows" one form for each column of the statement.`);
  };
  for (const [index, column] of columns.entries()) {
    if (!Object.hasOwn(shape, column)) {
      refuse(`The column ${JSON.stringify(column)} has no form`);
    }
    if (columns.indexOf(column) !== index) {
      refuse(`The column ${JSON.stringify(column)} comes twice`);
    }
  }
  const missing = Object.keys(shape).find((name) => !columns.includes(name));
  if (missing !== undefined) {
    refuse(`The form ${JSON.stringify(missing)} has no column`);
  }
  const forms = Object.entries(shape);
  const rowOf = (row: Answer["rows"][number]) =>
    Object.fromEntries(forms.map(([column, form]) => [column, fromDriver(form, row[column])]));
  return rows.map((row) => rowOf(row) as Row<S>);
}

const dialects = {
  postgres: { Adapter: PostgresAdapter, Introspector: PostgresIntrospector, Compiler: PostgresQueryCompiler },
  mariadb: { Adapter: MysqlAdapter, Introspector: MysqlIntrospector, Compiler: MysqlQueryCompiler },
};

/** It writes statements and reaches no server: each of its own ways to run one ends in this driver. */
function builderFor(engine: Engine): Session["build"] {
  const { Adapter, Introspector, Compiler } = dialects[engine];
  const refuse = async (): Promise<never> => {
    throw new TypeError("A statement runs only through session.rows or session.run.");
  };
  return new Kysely({
    dialect: {
      createDriver: () => ({
        ...{ init: async () => {}, destroy: async () => {}, releaseConnection: async () => {} },
        ...{ acquireConnection: refuse, beginTransaction: refuse },
        ...{ commitTransaction: refuse, rollbackTransaction: refuse },
      }),
      createAdapter: () => new Adapter(),
      createIntrospector: (db) => new Introspector(db),
      createQueryCompiler: () => new Compiler(),
    },
  });
}
