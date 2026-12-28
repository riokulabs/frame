// Opens a database and keeps its connections (RFC 16, rules 1 to 8).
import { AsyncLocalStorage } from "node:async_hooks";
import { Socket } from "node:net";
import type { Secret } from "@unpublished/contracts";
import type { Ref } from "@unpublished/schema";
import { beginStatement } from "../trace/trace.ts";
import {
  asNumber,
  type Calls,
  type ColumnType,
  callsOf,
  DatabaseError,
  faultIn,
  isTogether,
  type Keeping,
  markNamed,
  numberOf,
  proofOfSettings,
  refused,
  settingsThatStay,
  unavailable,
} from "../transaction/transaction.ts";
import { type AppPool, appPoolOver, type PoolWatch, type PoolWithSpare } from "./app-pool.ts";
import type { Place } from "./fair-queue.ts";
import { openMariadb, refusalInMariadb } from "./mariadb.ts";
import { type Names, namesFor, namesOnLine, tooManyPrepared } from "./names.ts";
import { timeOfNow } from "./place.ts";
import { poolOver } from "./pool.ts";
import { openPostgres, refusalInPostgres } from "./postgres.ts";
import { certificateCode, codeAlone, isMissing } from "./reason.ts";

export type { Forms } from "@unpublished/contracts";
export type { AppPool, PoolWatch } from "./app-pool.ts";
export { newSignIns, type Refused, strangers } from "./fair-queue.ts";
export {
  holdAnswer,
  leavePage,
  letHoldAllTexts,
  queueOfNow,
  refusedOfNow,
  refuseNow,
  roomForTexts,
  standIn,
  timeOfNow,
  withPlace,
} from "./place.ts";
export { type Spent, SpentTime } from "./spent-time.ts";

export type Engine = "postgres" | "mariadb";

export interface DatabaseOptions {
  readonly engine: Engine;
  readonly host: string;
  readonly port?: number;
  readonly name: string;
  readonly user: string;
  readonly password?: Secret;
  readonly tls?: false | { readonly ca: string }; // absent: the certificates that Node.js trusts
  readonly max?: number;
  /** Finds what a constraint is about, for an error (rule 45). `keyOf` of the tables gives it. */
  readonly keyOf?: (constraint: string, table: string) => KeyUse | undefined;
  /**
   * Called once when the server no longer works, and once when it works again, with the code of the server (rule 51). What
   * it throws is ignored.
   */
  readonly onState?: (state: { readonly works: boolean; readonly code?: string }) => void;
  /** Called once if this server, or a program before it, cannot keep names of statements. All goes on without them. */
  readonly onNamesOff?: () => void;
  /** The collection of a table, for a trace. Absent: each is one of the framework. */
  readonly collectionOf?: ((table: string) => string | undefined) | undefined;
  /** Hears how long calls wait for a connection, and what is run again. Absent: nobody counts. */
  readonly watch?: PoolWatch | undefined;
  readonly signal?: AbortSignal;
  /** How the text of statements is kept. Absent: `compared`, for development and tests. */
  readonly statements?: Keeping;
}

export interface Database extends Calls {
  readonly engine: Engine;
  close(signal?: AbortSignal): Promise<void>;
}

/** The collection and the fields that a constraint of the database is about. */
export interface KeyUse {
  readonly collection: Ref;
  readonly fields: readonly Ref[];
}

/** What a driver offers. It uses the socket that it is given, so that a connection can be broken off at any time. */
export interface Line {
  query(text: string, values: readonly unknown[]): Promise<Answer>;
  /** The server keeps the text under this name, and reads it only the first time. Absent where there are no names. */
  named?(name: string, text: string, values: readonly unknown[]): Promise<Answer>;
  /** The part of this text that the server has refused with this error, if it is one of several that went together. */
  failedPart?(error: unknown, text: string): Promise<string | undefined>;
  /**
   * Takes away what a caller left: settings, temporary tables, locks. Fails when a transaction is open, or undoes it. `behind` gives
   * the settings that stay on this connection.
   */
  clean(behind?: string): Promise<void>;
  /**
   * Ends a transaction, and cleans in the same message if it has to. `onAnswer` hears the answer to each statement at once: whatever fails after the
   * first one, it has ended as that says. Absent where one message is one statement.
   */
  finish?(
    how: EndOfTransaction,
    onAnswer: (answer: string) => void,
    behind: { readonly cleans: boolean; readonly settings: string | undefined },
  ): Promise<void>;
  /** What the server said with its last answer. Absent where nobody has to know it. */
  isInTransaction?(): boolean;
  end(): Promise<void>;
  /** The number that the server gave to this connection when it opened. A program in between names one of its own. */
  readonly openedAs: number | undefined;
}

export interface Answer {
  readonly rows: readonly Readonly<Record<string, unknown>>[];
  /** The names of all, also without a row. One that comes twice stands here twice. */
  readonly columns: readonly string[];
  /** What the server says of each of them. Undefined for a type that no table of the framework has. */
  readonly types: readonly (ColumnType | undefined)[];
  readonly count: number;
}

export type EndOfTransaction = "COMMIT" | "ROLLBACK";

export interface Connection {
  /** `isKept`: the same text comes again and again, so it may have a name. */
  query(text: string, values: readonly unknown[], isKept?: boolean): Promise<Answer>;
  /**
   * Ends a transaction, and cleans with it where that is one message. False if the server has ended it in the other way. It throws
   * only without an answer to that: when the cleaning fails, the connection is closed, and the transaction has ended all the same.
   * `leavesNothing`: no statement in it can have left something. Then a connection that keeps its settings is not reset.
   */
  finish(how: EndOfTransaction, leavesNothing?: boolean): Promise<boolean>;
  works(): boolean;
  /** Does not throw: when it cannot be cleaned within 5 seconds, like a statement, it is broken off. */
  clean(): Promise<void>;
  /**
   * After a look alone, which leaves nothing behind: whether no transaction is open. Then nothing is cleaned, unless another statement
   * follows. On MariaDB nobody can say it, so it is always true there, and the connection is cleaned all the same.
   */
  isAsFound(): Promise<boolean>;
  /**
   * What `proofOfSettings` says as long as the settings of this connection are as they were given. Undefined if none stay there: a
   * program in between may share it with others (RFC 81 rule 1).
   */
  proof?(): string | undefined;
  breakOff(): void;
  end(): Promise<void>;
  /** As `openedAs` of its line. */
  openedAs?(): Promise<Line["openedAs"]>;
}

export interface Pool {
  /**
   * Runs `run` with a connection that nobody else uses meanwhile. Whoever gets none within 2 seconds hears whether the
   * server answers (rule 5). It runs again when it threw an error of `notBegun`. `signal` ends only the waiting. `place`
   * says whose turn it takes, and `isChange` that it can write: while both wait, neither changing nor reading gets more than
   * half of the connections.
   */
  use<T>(
    run: (connection: Connection) => Promise<T>,
    signal?: AbortSignal,
    place?: Place,
    isChange?: boolean,
  ): Promise<T>;
  close(signal?: AbortSignal): Promise<void>;
  /** Called when a transaction on it is run again. */
  readonly onRepeat?: () => void;
}

/** For the first connection. The pool opens the others without anybody who waits for that alone. */
const firstMs = 5000;
const openMs = 20_000;
const cleanMs = 5000;
const mostUses = 1000;
const endMs = 1000;
const drivers = {
  postgres: { name: "pg", open: openPostgres, refusalOf: refusalInPostgres },
  mariadb: { name: "mariadb", open: openMariadb, refusalOf: refusalInMariadb },
};
const questions = {
  postgres:
    "SELECT current_setting('server_version_num') AS version, current_setting('server_version') AS shown, current_setting('server_encoding') AS encoding",
  mariadb: "SELECT VERSION() AS version",
};
/** Only for a server that has passed the check: MySQL has no such table. Without a cluster there is no row, or it says 0. */
const membersQuestion =
  "SELECT VARIABLE_VALUE AS members FROM information_schema.GLOBAL_STATUS WHERE VARIABLE_NAME = 'WSREP_CLUSTER_SIZE'";

/** Why this server cannot be used, from what it says about itself. */
export function checkServer(engine: Engine, server: { version: string; encoding?: string }): DatabaseError | undefined {
  const refuse = (message: string) => new DatabaseError("database.unsupported_server", message);
  if (engine === "postgres") {
    if (!(Number(server.version) >= 160000)) {
      return refuse("This server is not supported. Install PostgreSQL 16 or later.");
    }
    return server.encoding === "UTF8"
      ? undefined
      : refuse("The encoding of this database is not UTF-8. Create it with: ENCODING 'UTF8'.");
  }
  // MySQL answers too, but without this name.
  const [, major, minor] = /^(\d+)\.(\d+)\.\d+-MariaDB/iu.exec(server.version) ?? [];
  const version = Number(major) * 1000 + Number(minor);
  return version >= 11008 ? undefined : refuse("This server is not supported. Install MariaDB 11.8 or later.");
}

/** All connections of one database share the names. */
type Opening = DatabaseOptions & {
  readonly names: Names;
  /** Hears what each server says of itself, such as `16.4 (Debian 16.4-1)` or `11.8.3-MariaDB-ubu2404`. */
  readonly hearsVersion?: ((version: string, isInCluster: boolean) => void) | undefined;
  /** For a running app. A migration has limits of its own. */
  readonly keepsSettings?: boolean;
};

/** Gives the connection at once and says in `ready` when it can be used, so that it can be broken off before that. */
function start(options: Opening): { connection: Connection; ready: Promise<void> } {
  const socket = new Socket();
  const waiting = new Set<(error: DatabaseError) => void>();
  // A driver may never answer when its socket is gone, so whoever waits is told here.
  socket.on("close", () => {
    for (const reject of waiting) {
      reject(unavailable());
    }
  });
  const unlessBroken = <T>(work: Promise<T>) =>
    new Promise<T>((resolve, reject) => {
      waiting.add(reject);
      work.then(resolve, reject).finally(() => waiting.delete(reject));
    });
  const { open, refusalOf } = drivers[options.engine];
  const line = open(options, socket);
  const nameOf = namesOnLine(options.names);
  /** The text of the server can hold values, so it goes no further. */
  const failure = (error: unknown, text: string, name: string | undefined): DatabaseError => {
    const found = refused(refusalOf(error, text), text, options.keyOf);
    if (found.code === "database.unavailable") {
      socket.destroy();
      return found;
    }
    const code = found.cause?.code;
    if ((name !== undefined || code === tooManyPrepared) && options.names.refused(code, text)) {
      markNamed(found);
    }
    return socket.destroyed ? unavailable() : found;
  };
  /** Asked only while the connection stands, and before anybody else can use it. */
  const partThatFailed = async (error: unknown, text: string): Promise<string> => {
    if (socket.destroyed || error instanceof DatabaseError || !isTogether(text)) {
      return text;
    }
    const opened = await line;
    const part = await unlessBroken(opened.failedPart?.(error, text) ?? Promise.resolve(undefined)).catch(
      () => undefined,
    );
    return part ?? text;
  };
  const running = new Set<Promise<unknown>>();
  let isClean = false;
  let hasLeftNothing = false;
  /** Since the last reset, which takes away what nobody thought of. */
  let uses = 0;
  let proof: string | undefined;
  const behind = () => (proof === undefined ? undefined : settingsThatStay[options.engine]);
  const timed = <T>(text: string, ask: () => Promise<T>): Promise<T> => {
    isClean = false;
    hasLeftNothing = false;
    const hasAnswered = timeOfNow()?.begin("database");
    const endPart = beginStatement(options.engine, text);
    const answer = ask();
    running.add(answer);
    const end = (failed?: string) => {
      hasAnswered?.();
      endPart?.({ failed });
      running.delete(answer);
    };
    answer.then(
      () => end(),
      (error: unknown) => end(faultIn(error)),
    );
    return answer;
  };
  let opened: Line | undefined;
  line.then(
    (one) => {
      opened = one;
    },
    () => {}, // Whoever uses the connection hears it.
  );
  /** One promise for all that has to happen around a statement: this way is gone for each message. */
  const query: Connection["query"] = (text, values, isKept = false) => {
    isClean = false;
    hasLeftNothing = false;
    const hasAnswered = timeOfNow()?.begin("database");
    const endPart = beginStatement(options.engine, text);
    const answer = new Promise<Answer>((resolve, reject) => {
      let name: string | undefined;
      const fail = (error: unknown) => {
        waiting.delete(fail);
        partThatFailed(error, text)
          .then((part) => {
            throw failure(error, part, name);
          })
          .catch((found: unknown) => {
            end(faultIn(found));
            reject(found);
          });
      };
      const ask = (on: Line) => {
        const named = isKept ? on.named : undefined;
        name = named && nameOf(text);
        (named && name ? named(name, text, values) : on.query(text, values)).then((found) => {
          waiting.delete(fail);
          end();
          resolve(found);
        }, fail);
      };
      if (socket.destroyed) {
        fail(unavailable());
        return;
      }
      waiting.add(fail);
      if (opened === undefined) {
        line.then(ask).catch(fail);
      } else {
        ask(opened);
      }
    });
    const end = (failed?: string) => {
      hasAnswered?.();
      endPart?.({ failed });
      running.delete(answer);
    };
    running.add(answer);
    return answer;
  };
  /** But not for ever: a reset now and then takes away what nobody thought of. */
  const mayStay = () => proof !== undefined && uses < mostUses;
  const finish: Connection["finish"] = async (how, leavesNothing = false) => {
    const opened = await line;
    if (opened.finish === undefined) {
      await query(how, []);
      hasLeftNothing = leavesNothing;
      return true;
    }
    const cleans = !(leavesNothing && mayStay());
    uses = cleans ? 0 : uses + 1;
    const answers: string[] = [];
    await timed(how, async () => {
      try {
        if (socket.destroyed) {
          throw unavailable();
        }
        await unlessBroken(
          opened.finish?.(how, (answer) => answers.push(answer), { cleans, settings: behind() }) ?? Promise.resolve(),
        );
        isClean = true;
      } catch (error) {
        const found = error instanceof DatabaseError ? error : failure(error, how, undefined);
        socket.destroy(); // The server left out what came behind the error, so it is not clean.
        if (answers.length === 0) {
          throw found;
        }
      }
    });
    return answers[0] === how;
  };
  const breakOff = () => {
    socket.destroy();
  };
  const connection: Connection = {
    ...{ query, finish, breakOff },
    works: () => !socket.destroyed,
    openedAs: async () => (await line).openedAs,
    async isAsFound() {
      const { isInTransaction } = await line;
      // With a proof, the statement itself has asked MariaDB whether a transaction is open.
      isClean = isInTransaction === undefined ? proof !== undefined : !isInTransaction();
      return isClean || isInTransaction === undefined;
    },
    proof: () => proof,

    async clean() {
      if (isClean) {
        return;
      }
      const limit = setTimeout(breakOff, cleanMs);
      // The MariaDB driver sends a statement in two steps, and would clean between them.
      const cleaned = Promise.allSettled(running).then(async () => {
        const opened = await line;
        const settings = behind();
        uses += 1;
        // On MariaDB the reset would throw away what was prepared, and then each statement is prepared again.
        if (settings !== undefined && hasLeftNothing && mayStay() && options.names.areKept()) {
          await opened.query(settings, []);
          return;
        }
        uses = 0;
        await opened.clean(settings);
      });
      await unlessBroken(cleaned).catch(breakOff);
      clearTimeout(limit);
    },
    async end() {
      const limit = setTimeout(breakOff, endMs);
      await unlessBroken(line.then((opened) => opened.end())).catch(() => {});
      clearTimeout(limit);
      breakOff();
    },
  };
  /** Gives the settings that stay, if this is a connection to the server itself, and says what proves them from now on. */
  const settle = async (): Promise<string | undefined> => {
    const { openedAs } = await line;
    const [called] = (await query(`SELECT ${numberOf[options.engine]} AS number`, [])).rows;
    if (openedAs === undefined || asNumber(called?.["number"]) !== asNumber(openedAs)) {
      return undefined;
    }
    await query(settingsThatStay[options.engine], []);
    const [given] = (await query(`SELECT ${proofOfSettings[options.engine]} AS proof`, [])).rows;
    return String(given?.["proof"]);
  };
  const greet = async () => {
    await unlessBroken(line);
    const [server] = (await query(questions[options.engine], [])).rows;
    const { version, shown = version, encoding } = server ?? {};
    const problem = checkServer(options.engine, { version: String(version), encoding: String(encoding) });
    if (problem !== undefined) {
      throw problem;
    }
    const [cluster] = options.engine === "mariadb" ? (await query(membersQuestion, [])).rows : [];
    options.hearsVersion?.(String(shown), Number(cluster?.["members"] ?? 0) > 0);
    if (options.keepsSettings) {
      proof = await settle();
    }
  };
  return { connection, ready: greet() };
}

/** A connection that was asked who it is, within `ms`. */
async function connect(options: Opening, ms: number, signal: AbortSignal | undefined): Promise<Connection> {
  signal?.throwIfAborted();
  const { connection, ready } = start(options);
  const limit = setTimeout(connection.breakOff, ms);
  signal?.addEventListener("abort", connection.breakOff);
  try {
    await ready;
    signal?.throwIfAborted();
    return connection;
  } catch (error) {
    connection.breakOff();
    signal?.throwIfAborted();
    if (error instanceof DatabaseError) {
      throw error.code === "database.unsupported_server" ? error : unavailable(codeAlone(error.cause?.code));
    }
    if (isMissing(error)) {
      throw new Error(
        `The driver of the database is not installed. Run "npm install ${drivers[options.engine].name}".`,
      );
    }
    throw unavailable(codeAlone(drivers[options.engine].refusalOf(error, "")?.code ?? certificateCode(error)));
  } finally {
    clearTimeout(limit);
    signal?.removeEventListener("abort", connection.breakOff);
  }
}

/**
 * Connects once before it answers. Inside this package only: `index.ts` does not offer it. `triesAgain` is false for whoever
 * has rules of its own for a server that is away.
 */
export async function openPool(
  options: DatabaseOptions & Pick<Opening, "hearsVersion" | "keepsSettings"> & { readonly triesAgain?: boolean },
): Promise<PoolWithSpare> {
  const opening: Opening = { ...options, names: namesFor(options.onNamesOff) };
  const first = await connect(opening, firstMs, options.signal);
  // Whoever is the first to need a connection only happens to be. What goes wrong on it later is not theirs.
  const ofNobody = AsyncLocalStorage.snapshot();
  return poolOver((signal) => ofNobody(connect, opening, openMs, signal), first, options);
}

/** Where the tables are. On MariaDB, a database and a schema are the same. */
const schemas = { postgres: () => "public", mariadb: (name: string) => `\`${name.replaceAll("`", "``")}\`` };

const pools = new WeakMap<Database, AppPool>();
const versions = new WeakMap<Database, string>();

/** Opens the database, or throws (RFC 16, rule 1). */
export async function openDatabase(options: DatabaseOptions): Promise<Database> {
  let version = "";
  /** Also what a later connection hears: a server can join a cluster, or another one can take its place. */
  let isInCluster = false;
  const hearsVersion = (said: string, isMember: boolean) => {
    version ||= said;
    isInCluster ||= isMember;
  };
  const pool = appPoolOver(await openPool({ ...options, hearsVersion, keepsSettings: true }), options.max, {
    watch: options.watch,
    ownSchema: schemas[options.engine](options.name),
  });
  const database = {
    engine: options.engine,
    close: pool.close,
    ...callsOf(options.engine, pool, {
      keeping: options.statements,
      isInCluster: () => isInCluster,
      collectionOf: options.collectionOf,
    }),
  };
  pools.set(database, pool);
  versions.set(database, /^\d+(?:\.\d+)*/u.exec(version)?.[0] ?? "");
  return database;
}

/** Such as `16.4`, from the first connection. Nothing for a database that is only a stand-in. */
export const serverVersionOf = (database: Database): string | undefined => versions.get(database);

/**
 * Only for the tables of the framework that belong to no workspace, and only inside this package: `index.ts` does not
 * offer it. Nothing checks the workspace of a statement that is sent like this, so no table with records may stand in one.
 */
export function poolOf(database: Database): AppPool {
  const pool = pools.get(database);
  if (pool === undefined) {
    throw new TypeError("This database does not come from openDatabase.");
  }
  return pool;
}
