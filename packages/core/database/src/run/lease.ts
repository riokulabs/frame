// Only one run at a time changes the database, and one that lost it stops (RFC 19 rules 16 to 18).
import { setTimeout as sleep } from "node:timers/promises";
import type { Engine, Pool } from "../connect/connect.ts";
import type { MigrationProblem } from "../plan/plan.ts";
import { numberOf } from "../transaction/transaction.ts";
import { onServer, type Query, setUp, usualIdleMs } from "./journal.ts";
import { connectionShared, numbersSeen } from "./program-between.ts";

/** Ends a run. `problem` is what the person hears. */
export class RunStopped extends Error {
  readonly problem: MigrationProblem;

  constructor(problem: MigrationProblem) {
    super(problem.message);
    this.name = "RunStopped";
    this.problem = problem;
  }
}

const running = (): RunStopped =>
  new RunStopped({
    code: "migration.running",
    message: "Another run is changing this database.",
    where: [],
    fix: "Wait until it has ended. If it was killed, start again after a minute.",
  });
const lost = (): RunStopped =>
  new RunStopped({
    code: "migration.lost_lease",
    message: "This run was held up for too long, and another one may have begun since. So it stopped.",
    where: [],
    fix: "Start it again. It goes on where it stopped.",
  });

export interface Lease {
  /**
   * Runs `work` on one connection. Before each statement it asks there if this run still has the lease, and otherwise
   * throws `RunStopped`. It does so too when the server has another number for the connection than before: then a program in
   * between shares it with others. The time that is left is longer than the server lets the connection idle. So whoever sleeps
   * between the question and the statement finds the connection closed (`database.unavailable`), and may call this again.
   * After `closeAfter`, the connection is closed when `work` ends, also when it fails.
   */
  hold<T>(work: (query: Query, closeAfter: () => void) => Promise<T>): Promise<T>;
  /** Does not throw: a lease that cannot be given back ends by itself. */
  giveBack(): Promise<void>;
}

/** A test makes them shorter. */
export interface Limits {
  readonly renewMs: number;
  readonly idleMs: number;
  /** How long a renewal waits for the server, before it tries another connection. */
  readonly answerMs: number;
}
const usual: Limits = { renewMs: 15_000, idleMs: usualIdleMs, answerMs: 10_000 };
const leaseMs = 60_000;
const againMs = 1000;

// The clock is that of the database (rule 44). On PostgreSQL `now()` would stand still inside a transaction.
const dialects = {
  postgres: {
    now: "clock_timestamp()",
    // The column has milliseconds. Rounded up, the end would come after now, and the next run would be refused.
    ended: "date_trunc('milliseconds', clock_timestamp())",
    after: (s: number) => `clock_timestamp() + interval '${s} seconds'`,
    mark: "$1",
  },
  mariadb: {
    now: "UTC_TIMESTAMP(3)",
    ended: "UTC_TIMESTAMP(3)",
    after: (s: number) => `UTC_TIMESTAMP(3) + INTERVAL ${s} SECOND`,
    mark: "?",
  },
};

function statementsOf(engine: Engine) {
  const { now, ended, after, mark } = dialects[engine];
  const mine = `WHERE id = 1 AND holder = ${mark}`;
  const take = (holder: string) =>
    `UPDATE sys_migration_lease SET holder = ${holder}, expires_at = ${after(60)} WHERE id = 1 AND expires_at <= ${now}`;
  return {
    first:
      `INSERT INTO sys_migration_lease (id, holder, expires_at) VALUES (1, 0, ${ended}) ` +
      (engine === "postgres" ? "ON CONFLICT (id) DO NOTHING" : "ON DUPLICATE KEY UPDATE id = id"),
    take: engine === "postgres" ? `${take("holder + 1")} RETURNING holder` : take("LAST_INSERT_ID(holder + 1)"),
    ask: `SELECT ${numberOf[engine]} AS number FROM sys_migration_lease ${mine} AND expires_at >= ${after(30)}`,
    renew: `UPDATE sys_migration_lease SET expires_at = ${after(60)} ${mine} AND expires_at > ${now}`,
    end: `UPDATE sys_migration_lease SET expires_at = ${ended} ${mine} AND expires_at > ${now}`,
  };
}

/** Whether a run has the lease now, whichever it is. */
export const isLeased = async (query: Query, engine: Engine): Promise<boolean> =>
  (await query(`SELECT 1 FROM sys_migration_lease WHERE id = 1 AND expires_at > ${dialects[engine].now}`, [])).count >
  0;

/**
 * Takes the lease, or throws `RunStopped` when another run has it. It is renewed until it is given back. The pool needs
 * two connections, because one is for renewing while a long step runs.
 */
export async function takeLease(pool: Pool, engine: Engine, limits: Limits = usual): Promise<Lease> {
  const { first, take, ask, renew, end } = statementsOf(engine);
  const { isSame } = numbersSeen();
  const holder = await onServer(pool, engine, async (query) => {
    await query(first, []);
    const taken = await query(take, []);
    if (taken.count === 0) {
      throw running();
    }
    const [row] = engine === "postgres" ? taken.rows : (await query("SELECT LAST_INSERT_ID() AS holder", [])).rows;
    return Number(row?.holder);
  });

  /** Whether the lease was still ours. A server that does not answer is left, so that another connection is tried. */
  const change = (text: string) =>
    pool.use(async (connection) => {
      const limit = setTimeout(connection.breakOff, limits.answerMs);
      try {
        await setUp(connection, engine);
        return (await connection.query(text, [holder])).count > 0;
      } finally {
        clearTimeout(limit);
      }
    });
  const stop = new AbortController();
  const renewed = keepRenewing(() => change(renew), limits.renewMs, stop.signal);

  return {
    hold: (work) =>
      onServer(
        pool,
        engine,
        async (query, connection) => {
          let isLast = false;
          const asking: Query = async (text, values) => {
            const [row] = (await query(ask, [holder])).rows;
            if (row === undefined) {
              throw lost();
            }
            if (!isSame(connection, row["number"])) {
              throw new RunStopped(connectionShared);
            }
            return query(text, values);
          };
          try {
            return await work(asking, () => {
              isLast = true;
            });
          } finally {
            if (isLast) {
              connection.breakOff();
            }
          }
        },
        limits.idleMs,
      ),
    async giveBack() {
      stop.abort();
      await renewed;
      await change(end).catch(() => {});
    },
  };
}

/** Ends when the lease is lost. While the server cannot be reached, it tries again until the lease has run out. */
async function keepRenewing(renew: () => Promise<boolean>, renewMs: number, signal: AbortSignal): Promise<void> {
  let last = performance.now();
  let waitMs = renewMs;
  while (performance.now() - last < leaseMs) {
    try {
      await sleep(waitMs, undefined, { signal });
    } catch {
      return;
    }
    const began = performance.now();
    try {
      if (!(await renew())) {
        return;
      }
      last = began;
      waitMs = renewMs;
    } catch {
      waitMs = Math.min(againMs, renewMs);
    }
  }
}
