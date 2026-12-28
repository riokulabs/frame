// What the function of a call gets: a builder of statements, and the ways to run one (RFC 16, rules 13, 30 to 33,
// 37, 38 and 40).
import { checkValue } from "@unpublished/schema";
import {
  type AliasableExpression,
  type Compilable,
  expressionBuilder,
  Kysely,
  MysqlAdapter,
  MysqlIntrospector,
  MysqlQueryCompiler,
  type OrderByItemBuilder,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
} from "kysely";
import type { Answer, Engine } from "../connect/connect.ts";
import { aboutQuery, aboutStatement, isTraced, type NewPart } from "../trace/trace.ts";
import { type Claimed, claimWith } from "./claim.ts";
import { asKept, type Check, isKept } from "./kept.ts";
import { type LockIf, lockStatement } from "./lock.ts";
import { refuse } from "./refuse.ts";
import type { Work } from "./repeat.ts";
import { type Row, rowsOf, type Shape, type Whole, wholeOf } from "./rows.ts";
import { type Ask, sharing } from "./sharing.ts";
import { treeOf } from "./tied.ts";
import { countsOf, isOfOneRow, writesTogether } from "./together.ts";
import { type TokenKeyRow, tokenKeyStatements, tokenKeysFrom } from "./token-keys.ts";

export interface Session {
  readonly workspaceId: string;
  /** On a Galera cluster, another server can have saved something that this one does not know yet. */
  readonly isInCluster: boolean;
  readonly build: Kysely<Record<string, Record<string, unknown>>>;
  /**
   * For `orderBy`: this direction, with empty values as the lowest ones on both servers. PostgreSQL has to be told, and uses
   * the index of a field only for a list that says it (RFC 17 rule 16).
   */
  emptyLowest(descending: boolean): (order: OrderByItemBuilder) => OrderByItemBuilder;
  /** For a selection: how many bytes the JSON in this column takes as a text. PostgreSQL knows that only of a text. */
  jsonSize(column: string): AliasableExpression<number>;
  /** For a selection: the values of this column in their order, as one list. Read it with the form `json`. */
  listOf(column: string): AliasableExpression<string | null>;
  /** `isByKey`: it finds its rows by a whole key alone. Then one plan is right for every workspace, and PostgreSQL may keep it. */
  rows<const S extends Shape>(
    query: Compilable<unknown>,
    shape: S,
    about?: { readonly isByKey?: boolean },
  ): Promise<readonly Row<S>[]>;
  /** Gives the number of rows that the condition found. */
  run(query: Compilable<unknown>): Promise<number>;
  /**
   * Inserts and changes rows in several tables with one message, and gives the number of rows of each, as `run` does. Each writes given
   * values, into a table of its own, and finds its rows by their IDs. They go in this order, so a record stands before what points to it.
   */
  runAll(writes: readonly Compilable<unknown>[]): Promise<readonly number[]>;
  /**
   * Locks the rows with these IDs in one table of the workspace, in the order of their IDs, and gives those that exist.
   * Call it before you add a record that points to one of them (rule 35). With `version`, there is one ID. The
   * answer has it only if its row has this version and nobody else holds it: this does not wait.
   */
  lock(table: string, ids: readonly string[], version?: number): Promise<readonly string[]>;
  /**
   * Locks one row, and gives it as it is after the wait, like `whole`. Nothing if it is not there, or with `version` if it has another one or
   * somebody else holds it. Only its own columns: what other tables hold has to be read behind it. With `only`, nothing comes either if the
   * row does not fit, and `shape` has the value beside it too. On MariaDB, that is only for a lock with a version: it would wait for a row
   * before it looks whether it fits.
   */
  lockRow<const S extends Shape>(
    table: string,
    id: string,
    shape: S,
    version?: number,
    only?: LockIf,
  ): Promise<Whole<S> | undefined>;
  /**
   * Inserts one row whose key only one can have, and waits up to 2 seconds for another transaction that is saving the same
   * one. After "there" and "busy" the transaction can only end, and nothing of it is saved (rule 70).
   */
  claim(table: string, row: Readonly<Record<string, unknown>>): Promise<Claimed>;
  /**
   * The same session, but all statements that are sent with this one share a time. After that the next one fails with
   * `database.too_slow`, as one that the server ended. None of them may take longer than the call allows (RFC 27 rule 42).
   */
  within(allMs: number): Session;
  /** By the clock of the database, which is one for all servers of the app. It goes on inside a transaction. */
  now(): Promise<string>;
  /** The keys for the seals of tokens that count now, the newest first. */
  tokenKeys(): Promise<readonly TokenKeyRow[]>;
  /**
   * Reads every column of the rows with these IDs in one table of the workspace, in the order of their IDs. It locks
   * nothing. What `shape` does not name stands in `others`, so that a value of a newer release is not lost (rule 71).
   */
  whole<const S extends Shape>(table: string, ids: readonly string[], shape: S): Promise<readonly Whole<S>[]>;
}

const clocks: Readonly<Record<Engine, string>> = {
  postgres: "SELECT date_trunc('milliseconds', clock_timestamp()) AS moment",
  mariadb: "SELECT UTC_TIMESTAMP(3) AS moment",
};

/** What all sessions of one database share. */
export interface Server {
  readonly engine: Engine;
  readonly check: Check;
  readonly isInCluster: () => boolean;
  readonly collectionOf: (table: string) => string | undefined;
}

/** `query` has to be that of a transaction, and `work` sees whatever fails here (rule 16). */
export function makeSession(
  server: Server,
  workspaceId: string,
  query: Ask,
  work: Work,
  kind: "read" | "transaction",
): Session {
  const { engine, check, isInCluster, collectionOf } = server;
  // The check stands outside `work` and throws at once. What is refused there never reached the server, so it is no failed
  // statement: whoever catches it can go on, and when nobody does, the function throws and all is undone.
  const send = <A>(statement: ReturnType<Check>, take: (answer: Answer) => A, about?: NewPart, isByKey = false) => {
    // In a transaction that writes, PostgreSQL keeps the plan of what has a name. For a list, it would be the wrong one.
    const mayHaveName = isByKey || kind === "read" || engine === "mariadb";
    return work(async () =>
      take(
        await aboutStatement(about, () =>
          query(statement.sql, statement.parameters, undefined, mayHaveName && isKept(statement)),
        ),
      ),
    );
  };
  const aboutOf = (tree: () => unknown) => (isTraced() ? aboutQuery(tree(), collectionOf) : undefined);
  const aboutTable = (kind: "SelectQueryNode" | "InsertQueryNode", table: string) => {
    const node = { kind: "TableNode", table: { identifier: { name: table } } };
    return aboutOf(() => (kind === "SelectQueryNode" ? { kind, from: { froms: [node] } } : { kind, into: node }));
  };
  const checked = (statement: Compilable<unknown>) => check(statement, workspaceId);
  const own = { workspaceId, build: builderFor(engine) };
  return {
    ...own,
    isInCluster: isInCluster(),
    emptyLowest: (descending) => (order) => {
      const directed = descending ? order.desc() : order.asc();
      // MariaDB has no words for it, and always does it.
      return engine === "mariadb" ? directed : descending ? directed.nullsLast() : directed.nullsFirst();
    },
    jsonSize: (column) => {
      const { fn, cast, ref } = expressionBuilder<Record<string, Record<string, unknown>>, string>();
      return fn<number>("octet_length", [engine === "postgres" ? cast<string>(ref(column), "text") : ref(column)]);
    },
    listOf: (column) => {
      const { fn, ref } = expressionBuilder<Record<string, Record<string, unknown>>, string>();
      return fn
        .agg<string | null>(engine === "postgres" ? "json_agg" : "json_arrayagg", [ref(column)])
        .orderBy(ref(column));
    },
    rows: (statement, shape, { isByKey = false } = {}) =>
      send(
        checked(statement),
        (answer) => rowsOf(answer, shape),
        aboutOf(() => treeOf(statement)),
        isByKey,
      ),
    run: (statement) =>
      send(
        checked(statement),
        ({ count }) => count,
        aboutOf(() => treeOf(statement)),
        isOfOneRow(treeOf(statement)),
      ),
    runAll: (writes) => {
      const [first] = writes;
      return first === undefined
        ? Promise.resolve([])
        : send(
            writesTogether(engine, check, writes, workspaceId),
            (answer) => countsOf(answer, writes),
            aboutOf(() => treeOf(first)),
            true,
          );
    },
    lock: (table, ids, version) =>
      ids.length === 0
        ? Promise.resolve([])
        : send(
            lockStatement(own, engine, table, ids, check, { version }),
            (answer) => rowsOf(answer, { id: "id" }).map(({ id }) => String(id)),
            aboutTable("SelectQueryNode", table),
            true,
          ),
    lockRow: (table, id, shape, version, only) =>
      send(
        lockStatement(own, engine, table, [id], check, { version, isWhole: true, only }),
        (answer) => wholeOf(answer, shape)[0],
        aboutTable("SelectQueryNode", table),
        true,
      ),
    claim: (table, row) => {
      const statement = checked(own.build.insertInto(table).values(row));
      const about = aboutTable("InsertQueryNode", table);
      return work(() => aboutStatement(about, () => claimWith(engine, query, statement)));
    },
    within: (allMs) => makeSession(server, workspaceId, sharing(query, allMs), work, kind),
    now: () =>
      send(
        asKept({ sql: clocks[engine], parameters: [] }),
        (answer) => String(rowsOf(answer, { moment: "datetime" })[0]?.moment),
        undefined,
        true,
      ),
    tokenKeys: () => send(asKept({ sql: tokenKeyStatements[engine], parameters: [] }), tokenKeysFrom),
    whole: (table, ids, shape) =>
      ids.length === 0
        ? Promise.resolve([])
        : send(
            checked(everything(own, table, ids)),
            (answer) => wholeOf(answer, shape),
            aboutTable("SelectQueryNode", table),
            true,
          ),
  };
}

function everything(
  { build, workspaceId }: Pick<Session, "build" | "workspaceId">,
  table: string,
  ids: readonly string[],
) {
  if (!ids.every((id) => checkValue({ type: "id" }, id).ok)) {
    refuse("One of the IDs is none");
  }
  return build
    .selectFrom(table)
    .selectAll()
    .where("workspace_id", "=", workspaceId)
    .where("id", "in", ids)
    .orderBy("id");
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
