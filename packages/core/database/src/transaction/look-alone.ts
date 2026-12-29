// Who asks is looked up with one statement and no transaction (RFC 16 rules 93 to 98). So nothing says before it how the server is
// set, and what somebody has left on the connection must not change its answer.
import type { Answer, AppPool, Connection, Engine } from "../connect/connect.ts";
import { failedByName, unavailable } from "./errors.ts";
import { forgetOldPlans } from "./old-plans.ts";
import { onAnother, proofColumns, provedBy, withoutBeginning } from "./proven.ts";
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
  /**
   * It asks for one, by the whole key. PostgreSQL does not know how long a list is when it keeps a plan, and can then read all of a
   * workspace. So a look for several has no name.
   */
  readonly isOne: boolean;
  /** A column that is never empty in a row that was found. */
  readonly key: string;
}
/** With this in front of a look, a server that is set to give fewer rows, or no time, gives the same answer. */
const limits = `SET STATEMENT max_statement_time = ${usualMs / 1000}, sql_select_limit = 18446744073709551615 FOR `;

/** On a connection that keeps its settings, the answer also proves them, and it has a row for that when nothing was found. */
const proving = (engine: Engine, text: string) =>
  `SELECT p.*, l.* FROM (SELECT ${proofColumns[engine]}) AS p LEFT JOIN (${text}) AS l ON true`;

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
  alone(connection: Connection, hasNames: boolean): Promise<Ending<Rows> | undefined>;
  inTransaction(query: Ask): Promise<Rows>;
}

export function lookOnce(engine: Engine, pool: AppPool, { kind, statement, values, key, isOne }: Look): LookOnce {
  const all = looksOn(pool);
  const text = statement[engine](pool.ownSchema);
  let wasOpen = false;
  let needsTransaction = false;
  /** The rows, and whether the connection was as it should be. */
  const ask = async (connection: Connection, hasNames: boolean) => {
    if (connection.proof?.() !== undefined) {
      const mayHaveName = hasNames && (engine === "mariadb" || isOne);
      if (mayHaveName && engine === "postgres") {
        await forgetOldPlans(connection);
      }
      // The server itself ends what is too slow here, so any number of them can go at once.
      const answer = await connection.query(proving(engine, text), values[engine], mayHaveName);
      return { rows: answer.rows.filter((row) => row[key] !== null), found: await provedBy(connection, answer) };
    }
    // Nobody has said here how PostgreSQL plans. With a name, it would keep the plan from when the tables were small.
    const asks = () =>
      engine === "mariadb"
        ? connection.query(limits + text, values.mariadb, hasNames)
        : connection.query(text, values.postgres, false);
    const { rows } = await all.run(kind, connection, asks);
    return { rows, found: (await connection.isAsFound()) ? "as given" : "open" };
  };
  const send = async (connection: Connection, hasNames: boolean): Promise<Ending<Rows>> => {
    const answer = await withoutBeginning(connection, () => ask(connection, hasNames)).catch(endOf);
    if (!("rows" in answer)) {
      return answer;
    }
    if (answer.found === "as given") {
      return { value: answer.rows };
    }
    if (answer.found === "other") {
      needsTransaction = true; // It gives its own settings.
      throw onAnother(connection);
    }
    // Its time and its records are those of the beginning of a transaction that somebody has left open. That says nothing about how
    // quick the database is, so the second look goes alone too: a transaction would not notice another open one.
    if (wasOpen) {
      connection.breakOff();
      throw unavailable();
    }
    wasOpen = true;
    throw onAnother(connection);
  };
  return {
    async alone(connection, hasNames) {
      const mayBegin = connection.proof?.() !== undefined || all.mayBegin(kind);
      return mayBegin && !needsTransaction ? send(connection, hasNames) : undefined;
    },
    async inTransaction(query) {
      const { rows } = await query(text, values[engine], undefined, true);
      all.hasRead(kind);
      return rows;
    },
  };
}

function endOf(error: unknown): Ending<never> {
  if (failedByName(error)) {
    return { again: error.cause, withoutNames: true };
  }
  if (isConflict(error)) {
    return { again: error.cause };
  }
  throw error;
}
