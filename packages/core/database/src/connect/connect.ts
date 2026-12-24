// Opens a database and keeps its connections (RFC 16, rules 1 to 8).
import { Socket } from "node:net";
import type { Secret } from "@unpublished/contracts";
import type { Ref } from "@unpublished/schema";
import {
  type Calls,
  type ColumnType,
  callsOf,
  DatabaseError,
  refused,
  unavailable,
} from "../transaction/transaction.ts";
import { openMariadb, refusalInMariadb } from "./mariadb.ts";
import { placesFor } from "./places.ts";
import { openPostgres, refusalInPostgres } from "./postgres.ts";
import { certificateCode, codeAlone } from "./reason.ts";

export type { Forms } from "@unpublished/contracts";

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
  readonly signal?: AbortSignal;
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
  /** Takes away what a caller left: settings, temporary tables, locks. Fails when a transaction is open, or undoes it. */
  clean(): Promise<void>;
  end(): Promise<void>;
}

export interface Answer {
  readonly rows: readonly Readonly<Record<string, unknown>>[];
  /** The names of all, also without a row. One that comes twice stands here twice. */
  readonly columns: readonly string[];
  /** What the server says of each of them. Undefined for a type that no table of the framework has. */
  readonly types: readonly (ColumnType | undefined)[];
  readonly count: number;
}

export interface Connection {
  readonly query: Line["query"];
  works(): boolean;
  /** Does not throw: when it cannot be cleaned within a second, it is broken off. */
  clean(): Promise<void>;
  breakOff(): void;
  end(): Promise<void>;
}

export interface Pool {
  /** Runs `run` with a connection that nobody else uses meanwhile. */
  use<T>(run: (connection: Connection) => Promise<T>): Promise<T>;
  close(signal?: AbortSignal): Promise<void>;
}

const openMs = 5000;
const endMs = 1000;
const drivers = {
  postgres: { open: openPostgres, refusalOf: refusalInPostgres },
  mariadb: { open: openMariadb, refusalOf: refusalInMariadb },
};
const questions = {
  postgres: "SELECT current_setting('server_version_num') AS version, current_setting('server_encoding') AS encoding",
  mariadb: "SELECT VERSION() AS version",
};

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

/** Gives the connection at once and says in `ready` when it can be used, so that it can be broken off before that. */
function start(options: DatabaseOptions): { connection: Connection; ready: Promise<void> } {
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
  const send: Line["query"] = async (text, values) => {
    if (socket.destroyed) {
      throw unavailable();
    }
    try {
      const opened = await line;
      return await unlessBroken(opened.query(text, values));
    } catch (error) {
      // The text of the server can hold values, so it goes no further.
      const found = refused(refusalOf(error, text), text, options.keyOf);
      if (found.code === "database.unavailable") {
        socket.destroy();
      }
      throw socket.destroyed && found.code !== "database.unavailable" ? unavailable() : found;
    }
  };
  const running = new Set<Promise<Answer>>();
  const query: Line["query"] = (text, values) => {
    const answer = send(text, values);
    running.add(answer);
    const end = () => running.delete(answer);
    answer.then(end, end);
    return answer;
  };
  const breakOff = () => {
    socket.destroy();
  };
  const connection: Connection = {
    query,
    breakOff,
    works: () => !socket.destroyed,
    async clean() {
      const limit = setTimeout(breakOff, endMs);
      // The MariaDB driver sends a statement in two steps, and would clean between them.
      const cleaned = Promise.allSettled(running).then(async () => (await line).clean());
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
  const greet = async () => {
    await unlessBroken(line);
    const [server] = (await query(questions[options.engine], [])).rows;
    const { version, encoding } = server ?? {};
    const problem = checkServer(options.engine, { version: String(version), encoding: String(encoding) });
    if (problem !== undefined) {
      throw problem;
    }
  };
  return { connection, ready: greet() };
}

/** A connection that was asked who it is, within the time of rule 1. */
async function connect(options: DatabaseOptions, signal: AbortSignal | undefined): Promise<Connection> {
  signal?.throwIfAborted();
  const { connection, ready } = start(options);
  const limit = setTimeout(connection.breakOff, openMs);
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
    throw unavailable(codeAlone(drivers[options.engine].refusalOf(error, "")?.code ?? certificateCode(error)));
  } finally {
    clearTimeout(limit);
    signal?.removeEventListener("abort", connection.breakOff);
  }
}

/** What a pool holds. */
interface Held {
  readonly idle: Connection[];
  readonly used: Set<Connection>;
  readonly calls: Set<Promise<unknown>>;
  /** Aborted when the calls are broken off. Its reason is what they throw. */
  readonly stop: AbortController;
}

/** Waits for the calls that run, or breaks them off when `signal` is aborted (RFC 16, rule 8). */
async function closeAll({ idle, used, calls, stop }: Held, signal: AbortSignal | undefined): Promise<void> {
  let breakAll = () => {};
  const broken = new Promise<void>((resolve) => {
    breakAll = () => {
      stop.abort(unavailable());
      for (const connection of used) {
        connection.breakOff();
      }
      resolve();
    };
  });
  if (signal?.aborted) {
    breakAll();
  }
  signal?.addEventListener("abort", breakAll);
  await Promise.race([Promise.allSettled(calls), broken]);
  await Promise.all(idle.splice(0).map((connection) => connection.end()));
  signal?.removeEventListener("abort", breakAll);
}

/** Connects once before it answers. Inside this package only: `index.ts` does not offer it. */
export async function openPool(options: DatabaseOptions): Promise<Pool> {
  const first = await connect(options, options.signal);
  const held: Held = { idle: [first], used: new Set(), calls: new Set(), stop: new AbortController() };
  const { idle, used, calls, stop } = held;
  // Whoever has a place may have one connection. So there are never more of them than places.
  const places = placesFor(options.max ?? 10);
  let isClosed = false;

  const call = async <T>(run: (connection: Connection) => Promise<T>): Promise<T> => {
    await places.take();
    try {
      stop.signal.throwIfAborted();
      const connection = idle.pop() ?? (await connect(options, stop.signal));
      used.add(connection);
      try {
        return await run(connection);
      } finally {
        if (connection.works()) {
          await connection.clean();
        }
        used.delete(connection);
        if (connection.works()) {
          idle.push(connection);
        }
      }
    } finally {
      places.give();
    }
  };
  return {
    async use(run) {
      if (isClosed) {
        throw unavailable();
      }
      const running = call(run);
      calls.add(running);
      return running.finally(() => calls.delete(running));
    },
    async close(signal) {
      isClosed = true;
      await closeAll(held, signal);
    },
  };
}

const pools = new WeakMap<Database, Pool>();

/** Opens the database, or throws (RFC 16, rule 1). */
export async function openDatabase(options: DatabaseOptions): Promise<Database> {
  const pool = await openPool(options);
  const database = { engine: options.engine, close: pool.close, ...callsOf(options.engine, pool) };
  pools.set(database, pool);
  return database;
}

/**
 * Only for the tables of the framework that belong to no workspace, and only inside this package: `index.ts` does not
 * offer it. Nothing checks the workspace of a statement that is sent like this, so no table with records may stand in one.
 */
export function poolOf(database: Database): Pool {
  const pool = pools.get(database);
  if (pool === undefined) {
    throw new TypeError("This database does not come from openDatabase.");
  }
  return pool;
}
