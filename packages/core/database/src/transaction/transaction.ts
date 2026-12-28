// Transactions and their statements (RFC 16): what the rest of the package may use from this folder. From connect/ it
// takes only types, because connect/ needs this file: no circle.
import { AsyncLocalStorage } from "node:async_hooks";
import { checkValue } from "@unpublished/schema";
import type { Answer, AppPool, Connection, Engine, Pool } from "../connect/connect.ts";
import { partOf } from "../trace/trace.ts";
import {
  DatabaseError,
  faultIn,
  isAway,
  isFull,
  notBegun,
  readOnly,
  type ServerCause,
  takesNoChanges,
  unavailable,
} from "./errors.ts";
import { type FormStage, formsOf, formTable, stageAlone } from "./form-in-use.ts";
import { checkFor, type Keeping } from "./kept.ts";
import { type Look, lookOnce } from "./look-alone.ts";
import { type Ending, isConflict, repeat, runOnce, type Transaction, type Work } from "./repeat.ts";
import { makeSession, type Session } from "./session.ts";
import { type Ask, checkedMs, limitsOf, usualMs } from "./sharing.ts";

export { forbiddenPart } from "./allowed.ts";
export {
  beginningOf,
  busy,
  DatabaseError,
  faultIn,
  isAway,
  isForbidden,
  isFull,
  leavePool,
  markNamed,
  type Refusal,
  refused,
  type ServerCause,
  unavailable,
} from "./errors.ts";
export { columnAs } from "./form.ts";
export { countedOn, type FormInUse, formsOf, formTable, ownForm, trackForms } from "./form-in-use.ts";
export type { Keeping } from "./kept.ts";
export type { Look } from "./look-alone.ts";
export { type Reading, readingOn } from "./reading.ts";
export { isConflict, tryAgain, type Work } from "./repeat.ts";
export type { Row, Shape, Whole } from "./rows.ts";
export type { Session } from "./session.ts";
export { checkedStatement } from "./tied.ts";
export { TooManyValues } from "./to-sql.ts";
export { isTogether, partOfBlock, questionOfPart } from "./together.ts";
export { type TokenKeyRow, tokenKeyStatements, tokenKeysFrom } from "./token-keys.ts";
export { type ColumnType, fromDriver, fromOther, stored } from "./values.ts";

export interface CallOptions {
  /** How long each statement may take, in milliseconds. Absent: 5000. */
  readonly statementMs?: number;
  /** Aborted before saving began, it undoes all, and the call throws its reason. */
  readonly signal?: AbortSignal;
  /** Only for a question that failed because one of its statements had a name. */
  readonly withoutNames?: boolean;
}

/** The two ways to reach records. Both name one workspace (rule 9). */
export interface Calls {
  read<T>(workspaceId: string, run: (session: Session) => Promise<T>, options?: CallOptions): Promise<T>;
  transaction<T>(workspaceId: string, run: (session: Session) => Promise<T>, options?: CallOptions): Promise<T>;
}

// Each time and not once for a connection, because a program between app and server may share it with others (rule 42).
// On PostgreSQL they end with the transaction. The schema stands before the function, because the path is not ours yet.
// Without `pg_temp` at its end, PostgreSQL looks there first, and reads a temporary table of somebody else in place of ours.
// The limits of time: for a row that somebody else has, for a transaction in which nothing is sent, so that a process that
// stands still lets go of its locks, and for a statement. MariaDB counts in seconds.
const settings = {
  postgres: (statementMs: number) =>
    "SELECT pg_catalog.set_config('search_path', 'public, pg_temp', true), pg_catalog.set_config('TimeZone', 'UTC', true), " +
    "pg_catalog.set_config('DateStyle', 'ISO', true), pg_catalog.set_config('extra_float_digits', '1', true), " +
    "pg_catalog.set_config('client_encoding', 'UTF8', true), pg_catalog.set_config('lock_timeout', '3000', true), " +
    "pg_catalog.set_config('idle_in_transaction_session_timeout', '10000', true), " +
    // A statement with a name would else get one plan for a small and for a huge workspace.
    "pg_catalog.set_config('plan_cache_mode', 'force_custom_plan', true), " +
    `pg_catalog.set_config('statement_timeout', '${statementMs}', true)`,
  mariadb: (statementMs: number) =>
    "SET NAMES utf8mb4, time_zone = '+00:00', foreign_key_checks = 1, sql_select_limit = 18446744073709551615, " +
    "sql_mode = 'STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION,NO_ZERO_DATE,NO_ZERO_IN_DATE', " +
    `innodb_lock_wait_timeout = 3, idle_transaction_timeout = 10, max_statement_time = ${statementMs / 1000}`,
};

// Said each time, because a server can be set to any level. All statements of a `read` see the database at the moment of
// the first one, so nobody gets a record that was written after their right had ended.
const levels = { read: "REPEATABLE READ", transaction: "READ COMMITTED" };
const access = { read: "READ ONLY", transaction: "READ WRITE" };
const beginnings = {
  // Both in one message, which saves a way to the server and back. Behind BEGIN, the settings stand inside the transaction.
  postgres: (kind: keyof Calls, statementMs: number) => [
    `BEGIN ISOLATION LEVEL ${levels[kind]} ${access[kind]}; ${settings.postgres(statementMs)}`,
  ],
  // All in one message too: with `autocommit = 0`, the next statement begins a transaction. The cleaning takes these settings away.
  // Newer servers call the first two `transaction_…`, and know these names as well.
  mariadb: (kind: keyof Calls, statementMs: number) => [
    `${settings.mariadb(statementMs)}, tx_isolation = '${levels[kind].replace(" ", "-")}', ` +
      `tx_read_only = ${kind === "read" ? 1 : 0}, autocommit = 0`,
  ],
};

interface CallsOptions {
  readonly keeping?: Keeping | undefined;
  readonly isInCluster?: () => boolean;
  readonly collectionOf?: ((table: string) => string | undefined) | undefined;
}

/**
 * Makes the session of one workspace in a transaction that has begun. Inside this package only: whoever has it can write
 * for any workspace that they name.
 */
export function sessionsOn(engine: Engine, { keeping, isInCluster = () => false, collectionOf }: CallsOptions = {}) {
  const server = {
    engine,
    check: checkFor(engine, keeping),
    isInCluster,
    collectionOf: collectionOf ?? (() => undefined),
  };
  return (workspaceId: string, query: Ask, work: Work): Session => makeSession(server, workspaceId, query, work);
}

export function callsOf(engine: Engine, pool: Pool, options?: CallsOptions): Calls {
  const sessionOf = sessionsOn(engine, options);
  const call =
    (kind: keyof Calls): Calls["read"] =>
    (workspaceId, run, options) => {
      const inSession = (query: Ask, work: Work) => run(sessionOf(workspaceId, query, work));
      return inWorkspace(engine, pool, kind, workspaceId, inSession, options);
    };
  return { read: call("read"), transaction: call("transaction") };
}

/**
 * Each transaction of a workspace begins here. Inside this package only: nothing here looks for the workspace in a
 * statement, so whoever calls it writes that into each one.
 */
export async function inWorkspace<T>(
  engine: Engine,
  pool: Pool,
  kind: keyof Calls,
  workspaceId: string,
  run: (query: Ask, work: Work) => Promise<T>,
  options?: CallOptions,
): Promise<T> {
  if (!checkValue({ type: "id" }, workspaceId).ok) {
    throw new DatabaseError(
      "workspace.missing",
      "No workspace was named, or not by its ID. Run this code for a request, a job or an event.",
    );
  }
  return inTransaction(engine, pool, kind, run, options);
}

interface InTransactionOptions<T> extends CallOptions {
  /** Gives the result without a transaction, or nothing if it needs one. */
  readonly alone?: (connection: Connection, hasNames: boolean) => Promise<Ending<T>> | undefined;
}

/** Who has this token or this cookie. It counts like a transaction that reads, and needs none while the database is quick. */
export function lookUp(engine: Engine, pool: AppPool, look: Look): Promise<Answer["rows"]> {
  const { alone, inTransaction: rowsWith } = lookOnce(engine, pool, look);
  return inTransaction(engine, pool, "read", (query, work) => work(() => rowsWith(query)), { alone });
}

/** For each pool, what runs inside the function of a call. It outlives the call in whatever the function left behind. */
const outer = new WeakMap<Pick<Pool, "use">, AsyncLocalStorage<{ holds: boolean }>>();

/**
 * One transaction, begun again after a conflict. Inside this package only: nothing here looks for the workspace in a
 * statement, so whoever calls it does that, or reaches only tables that belong to none. `stage` says how this transaction
 * writes and reads what a form of the framework's own tables has moved: an older version can still run beside this one.
 */
export async function inTransaction<T>(
  engine: Engine,
  pool: Pick<Pool, "use" | "onRepeat">,
  kind: keyof Calls,
  run: (query: Ask, work: Work, stage: (form: number) => Promise<FormStage>) => Promise<T>,
  { statementMs = usualMs, signal, withoutNames = false, alone }: InTransactionOptions<T> = {},
): Promise<T> {
  const beginning = beginnings[engine](kind, checkedMs(statementMs));
  const inside = outer.get(pool) ?? new AsyncLocalStorage();
  outer.set(pool, inside);
  if (inside.getStore()?.holds) {
    // It would wait for a second connection while it holds the first (rule 22).
    throw new TypeError("A call stands inside the function of another one on the same database. Use its session.");
  }
  let before: boolean | undefined;
  let tries = 0;
  return repeat(async (hasNames) => {
    if (before === hasNames) {
      pool.onRepeat?.(); // Not after a try that failed because of a name: nobody was in its way.
    }
    before = hasNames;
    const own = { holds: true };
    try {
      tries += 1;
      const part = { kind: "transaction", name: "transaction", values: { "fw.try": tries } } as const;
      const once = async (connection: Connection) => {
        // From before the transaction begins, so `contract` waits for each one that may have read an older form.
        const open = formsOf(pool)?.enter();
        try {
          const looking = alone?.(connection, hasNames);
          if (looking !== undefined) {
            return await looking;
          }
          const transaction = await begin(engine, connection, kind, beginning, {
            statementMs,
            hasNames: hasNames && !withoutNames,
          });
          const commit = async () => {
            if (kind === "transaction") {
              open?.mayStillSave();
            }
            await transaction.commit();
          };
          return await runOnce(
            { ...transaction, commit },
            (work) => {
              const read = async () => {
                const [row] = (await transaction.query(`SELECT oldest, filled FROM ${formTable} WHERE one = 1`, []))
                  .rows;
                return { oldest: Number(row?.["oldest"]), filled: Number(row?.["filled"]) };
              };
              const stage = (form: number) =>
                work(() => (open === undefined ? stageAlone(form, read) : open.stage(form, read)));
              return inside.run(own, run, transaction.query, work, stage);
            },
            signal,
          );
        } finally {
          open?.left(connection.works());
        }
      };
      const inPart = (connection: Connection) => partOf(part, () => once(connection), endOfTry, faultIn);
      return await pool.use(inPart, signal, undefined, kind === "transaction");
    } finally {
      own.holds = false;
    }
  }, signal);
}

const endOfTry = (ended: object) => ("again" in ended ? { failed: "database.conflict" } : {});

/** A standby of PostgreSQL refuses to begin with this. For every other statement it means "not supported". */
const standby = "0A000";
/** For a transaction that could not begin. */
function refuseReadOnly(kind: "read" | "transaction", cause: ServerCause | undefined): void {
  if (kind === "transaction" && cause !== undefined && (cause.code === standby || readOnly.has(cause.code))) {
    throw takesNoChanges(cause);
  }
}
const saveMs = 5000;
/** The longest that a timer can wait. */
const longestMs = 2 ** 31 - 1;

async function begin(
  engine: Engine,
  connection: Connection,
  kind: keyof Calls,
  statements: readonly string[],
  { statementMs, hasNames }: { readonly statementMs: number; readonly hasNames: boolean },
): Promise<Transaction> {
  let hasEnded = false;
  let isHung = false;
  // A server that hangs keeps no limit, so the connection is broken off here (rules 47 and 48). Whoever waits for it
  // then hears `database.unavailable`.
  const within = async <T>(ms: number, send: () => Promise<T>): Promise<T> => {
    const limit = setTimeout(() => {
      isHung = true;
      connection.breakOff();
    }, ms);
    try {
      return await send();
    } catch (error) {
      const cause = error instanceof DatabaseError ? error.cause : undefined;
      throw kind === "transaction" && cause !== undefined && readOnly.has(cause.code) ? takesNoChanges(cause) : error;
    } finally {
      clearTimeout(limit);
    }
  };
  const usual = Math.min(statementMs + 1000, longestMs);
  const ask = (text: string, values: readonly unknown[], ms = usual, isKept = false) =>
    within(ms, () => connection.query(text, values, isKept && hasNames));
  const limits = limitsOf(engine, statementMs, (text, values, ms, isKept) =>
    ask(text, values, Math.min(ms + 1000, longestMs), isKept),
  );
  const commit = async () => {
    hasEnded = true;
    if (!connection.works()) {
      throw unavailable(); // It broke before, so nothing was saved (rule 20).
    }
    await limits.restore();
    const hasSaved = await within(saveMs, () => connection.finish("COMMIT")).catch((error: unknown) => {
      // A `read` had nothing to save.
      throw kind === "read" || isConflict(error) ? error : outcomeUnknown(error);
    });
    if (!hasSaved && kind === "transaction") {
      throw new DatabaseError("database.failed", "The database undid this transaction in place of saving it.");
    }
  };
  try {
    for (const statement of statements) {
      await ask(statement, []);
    }
  } catch (error) {
    connection.breakOff();
    const cause = error instanceof DatabaseError ? error.cause : undefined;
    refuseReadOnly(kind, cause);
    // One that the server refused for another reason would be refused again.
    const isBroken = error instanceof DatabaseError && error.code === "database.unavailable";
    const mayPass = cause === undefined || isAway(cause) || isFull(cause);
    throw isBroken && mayPass ? notBegun(error, isHung ? "hung" : "broke") : error;
  }
  return {
    async query(text, values, ms, isKept) {
      // The connection may belong to the next caller by now.
      if (hasEnded) {
        throw new TypeError("This session was used after its function ended. Wait for each statement in the function.");
      }
      return limits.ask(text, values, ms, isKept);
    },
    commit,
    undo: async () => {
      hasEnded = true;
      try {
        await within(usual, () => connection.finish("ROLLBACK"));
      } catch {
        connection.breakOff();
      }
    },
  };
}

/** Whether it was saved shows only in the database (rule 21). */
function outcomeUnknown(error: unknown): DatabaseError {
  return new DatabaseError(
    "database.outcome_unknown",
    "Saving did not end as it should, so nobody knows whether this was saved. Look for it before you do it again.",
    error instanceof DatabaseError ? error.cause : undefined,
  );
}
