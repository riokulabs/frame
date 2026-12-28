// Who asks is looked up with one statement and no transaction (RFC 16 rules 93 to 98). So nothing says before it how the server is
// set, and what somebody has left on the connection must not change its answer.
import type { Answer, AppPool, Connection, Engine } from "../connect/connect.ts";
import { DatabaseError, failedByName, isAway, isFull, notBegun, unavailable } from "./errors.ts";
import { type Ending, isConflict } from "./repeat.ts";
import { type Ask, usualMs } from "./sharing.ts";

/** The two that there are. They read different tables, and one of these can be locked alone. */
export type LookKind = "token" | "sign-in";
type Rows = Answer["rows"];

/** After so long, the next ones of its kind go in a transaction, where the server itself ends what is too slow. */
const slowMs = 1000;

/** `own` stands in front of each table. On MariaDB, a look brings the limits that a transaction would have. */
export interface Look {
  readonly kind: LookKind;
  readonly statement: Readonly<Record<Engine, (own: string) => string>>;
  readonly values: Readonly<Record<Engine, readonly unknown[]>>;
}
/** With this in front of a look, a server that is set to give fewer rows, or no time, gives the same answer. */
const limits = `SET STATEMENT max_statement_time = ${usualMs / 1000}, sql_select_limit = 18446744073709551615 FOR `;

/** Of one opened database. */
class LooksAlone {
  readonly #most: number;
  readonly #slow = new Set<LookKind>();
  #busy = 0;

  /** A look that is too slow costs its connection. So never more than half of them can go at once. */
  constructor({ mostConnections }: Pick<AppPool, "mostConnections">) {
    this.#most = Math.ceil((mostConnections - 1) / 2);
  }

  mayBegin(kind: LookKind): boolean {
    return this.#busy < this.#most && !this.#slow.has(kind);
  }

  /** One in a transaction has read its rows, or that there are none. */
  hasRead(kind: LookKind): void {
    this.#slow.delete(kind);
  }

  async run<T>(kind: LookKind, connection: Connection, send: () => Promise<T>): Promise<T> {
    this.#busy += 1;
    const late = setTimeout(() => this.#slow.add(kind), slowMs);
    try {
      return await send();
    } finally {
      this.#busy -= 1;
      clearTimeout(late);
      if (!connection.works()) {
        this.#slow.add(kind);
      }
    }
  }
}
const looks = new WeakMap<object, LooksAlone>();
function looksOn(pool: AppPool): LooksAlone {
  const known = looks.get(pool) ?? new LooksAlone(pool);
  looks.set(pool, known);
  return known;
}

/** How one look gets its rows, over a connection that it has for itself. */
export interface LookOnce {
  /** Nothing: it has to go in a transaction. */
  alone(connection: Connection, hasNames: boolean): Promise<Ending<Rows>> | undefined;
  inTransaction(query: Ask): Promise<Rows>;
}

export function lookOnce(engine: Engine, pool: AppPool, { kind, statement, values }: Look): LookOnce {
  const all = looksOn(pool);
  const text = statement[engine](pool.ownSchema);
  let wasOpen = false;
  const send = async (connection: Connection, hasNames: boolean): Promise<Ending<Rows>> => {
    let isHung = false;
    const limit = setTimeout(() => {
      isHung = true;
      connection.breakOff();
    }, usualMs + 1000);
    try {
      const asks = () => connection.query(engine === "mariadb" ? limits + text : text, values[engine], hasNames);
      const { rows } = await all.run(kind, connection, asks);
      if (await connection.isAsFound()) {
        return { value: rows };
      }
    } catch (error) {
      return endOf(error, isHung);
    } finally {
      clearTimeout(limit);
    }
    // Its time and its records are those of the beginning of a transaction that somebody has left open. That says nothing about how
    // quick the database is, so the second look goes alone too: a transaction would not notice another open one.
    connection.breakOff();
    const isSecond = wasOpen;
    wasOpen = true;
    throw isSecond ? unavailable() : notBegun(unavailable(), "broke");
  };
  return {
    alone: (connection, hasNames) => (all.mayBegin(kind) ? send(connection, hasNames) : undefined),
    async inTransaction(query) {
      const { rows } = await query(text, values[engine], undefined, true);
      all.hasRead(kind);
      return rows;
    },
  };
}

function endOf(error: unknown, isHung: boolean): Ending<never> {
  if (failedByName(error)) {
    return { again: error.cause, withoutNames: true };
  }
  if (isConflict(error)) {
    return { again: error.cause };
  }
  if (error instanceof DatabaseError && error.code === "database.unavailable") {
    const { cause } = error;
    throw cause === undefined || isAway(cause) || isFull(cause) ? notBegun(error, isHung ? "hung" : "broke") : error;
  }
  throw error;
}
