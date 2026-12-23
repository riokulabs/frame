// What the function of a call gets: a builder of statements, and the two ways to run one (RFC 16, rules 13, 30 to 32,
// 37, 38 and 40).
import {
  type Compilable,
  Kysely,
  MysqlAdapter,
  MysqlIntrospector,
  MysqlQueryCompiler,
  type OperationNode,
  OperationNodeTransformer,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type QueryId,
  ValueNode,
} from "kysely";
import type { Answer, Engine, Forms, Line } from "../connect/connect.ts";
import { asParameter, fromDriver, sqlOf } from "./values.ts";

/** The form of each column that a statement gives. */
export type Shape = Readonly<Record<string, keyof Forms>>;
export type Row<S extends Shape> = { readonly [K in keyof S]: Forms[S[K]] | null };

export interface Session {
  readonly workspaceId: string;
  readonly build: Kysely<Record<string, Record<string, unknown>>>;
  rows<const S extends Shape>(query: Compilable<unknown>, shape: S): Promise<readonly Row<S>[]>;
  /** Gives the number of rows that the condition found. */
  run(query: Compilable<unknown>): Promise<number>;
}

/** `query` has to be that of a transaction. */
export function makeSession(engine: Engine, workspaceId: string, query: Line["query"]): Session {
  const values = new ValuesFor(engine);
  const compiler = new dialects[engine].Compiler();
  const send = async (statement: Compilable<unknown>): Promise<Answer> => {
    const { query: tree, queryId } = statement.compile();
    // Made once more, because only now it is known how this server wants what `stored` gave.
    const { sql, parameters } = compiler.compileQuery(values.transformNode(tree, queryId), queryId);
    return query(sql, parameters.map(asParameter));
  };
  return {
    workspaceId,
    build: builderFor(engine),
    rows: (statement, shape) => known(send(statement).then((answer) => rowsOf(answer, shape))),
    run: (statement) => known(send(statement).then(({ count }) => count)),
  };
}

/** An error that nobody waits for would end the process. Whoever waits still gets it. */
function known<T>(work: Promise<T>): Promise<T> {
  work.catch(() => {});
  return work;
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

/** Puts the SQL for one server in the place of each value that `stored` made. */
class ValuesFor extends OperationNodeTransformer {
  readonly #engine: Engine;

  constructor(engine: Engine) {
    super();
    this.#engine = engine;
  }

  protected override transformNodeImpl<T extends OperationNode>(node: T, queryId?: QueryId): T {
    return ValueNode.is(node)
      ? (sqlOf(this.#engine, node) as OperationNode as T)
      : super.transformNodeImpl(node, queryId);
  }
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
