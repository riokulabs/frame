// A statement without a transaction, on a connection that keeps its settings. Its answer proves them (RFC 81 rules 1 to 5 and 16).
import type { Answer, Connection, Engine } from "../connect/connect.ts";
import { DatabaseError, isAway, isFull, notBegun, unavailable } from "./errors.ts";
import { forgetOldPlans } from "./old-plans.ts";
import { type Ending, runOnce, tryAgain, type Work } from "./repeat.ts";
import { proofOfSettings } from "./settings.ts";
import { type Ask, usualMs } from "./sharing.ts";

/** The columns that prove it. PostgreSQL says with each answer whether a transaction is open, and MariaDB is asked. */
export const proofColumns: Readonly<Record<Engine, string>> = {
  postgres: `(SELECT ${proofOfSettings.postgres}) AS fw_proof`,
  mariadb: `(SELECT ${proofOfSettings.mariadb}) AS fw_proof, @@in_transaction + 0 AS fw_open`,
};

/** `other`: a setting, the account or the server's connection. `open`: somebody has left a transaction open. */
export async function provedBy(connection: Connection, { rows }: Answer): Promise<"as given" | "other" | "open"> {
  const [first] = rows;
  const isAsFound = await connection.isAsFound();
  if (first?.["fw_proof"] !== connection.proof?.()) {
    return "other";
  }
  return isAsFound && Number(first?.["fw_open"] ?? 0) === 0 ? "as given" : "open";
}

/** Gives the connection up, so that the pool runs the same once more on another one. */
export function onAnother(connection: Connection): Error {
  connection.breakOff();
  return notBegun(unavailable(), "broke");
}

/** A server that hangs keeps no limit, so the connection is broken off. Nothing had begun before this statement. */
export async function withoutBeginning<T>(connection: Connection, send: () => Promise<T>): Promise<T> {
  let isHung = false;
  const limit = setTimeout(() => {
    isHung = true;
    connection.breakOff();
  }, usualMs + 1000);
  try {
    return await send();
  } catch (error) {
    if (error instanceof DatabaseError && error.code === "database.unavailable") {
      const { cause } = error;
      throw cause === undefined || isAway(cause) || isFull(cause) ? notBegun(error, isHung ? "hung" : "broke") : error;
    }
    throw error;
  } finally {
    clearTimeout(limit);
  }
}

/** `record`: one by its whole ID, and nothing in the statement reads another table but for who asks. */
export type Alone = "list" | "record";

/**
 * For a function of a session that sends one statement. An answer without a row proves nothing, so another one may follow until one has
 * a row. Gives nothing when it needs a transaction, also once it has tried: that one can begin on the same connection at once.
 */
export function aloneOn<T>(
  engine: Engine,
  kind: Alone,
  run: (query: Ask, work: Work) => Promise<T>,
  signal?: AbortSignal,
): (connection: Connection, hasNames: boolean) => Promise<Ending<T> | undefined> {
  let needsTransaction = false;
  let wasOpen = false;
  return async (connection, hasNames) => {
    if (needsTransaction || connection.proof?.() === undefined) {
      return undefined;
    }
    let broken: Error | undefined;
    let isProven = false;
    const giveUp = (): Error => {
      needsTransaction = true;
      broken = onAnother(connection);
      return broken;
    };
    const prove = async (answer: Answer) => {
      const found = await provedBy(connection, answer);
      if (found === "other") {
        throw giveUp();
      }
      if (found === "open") {
        // A transaction would not notice another open one, so the second try goes alone too.
        broken = wasOpen ? unavailable() : onAnother(connection);
        connection.breakOff();
        wasOpen = true;
        throw broken;
      }
      isProven = true;
    };
    const query: Ask = async (text, values, ms = usualMs, isKept = false) => {
      if (isProven || ms < usualMs || !text.startsWith("select ")) {
        needsTransaction = true;
        throw tryAgain();
      }
      const proving = `select ${proofColumns[engine]}, ${text.slice("select ".length)}`;
      // PostgreSQL keeps the plan of what has a name. For a list, one for a small and a huge workspace would be the worst.
      const mayHaveName = isKept && hasNames && (engine === "mariadb" || kind === "record");
      const answer = await withoutBeginning(connection, async () => {
        if (mayHaveName && engine === "postgres") {
          await forgetOldPlans(connection);
        }
        return connection.query(proving, values, mayHaveName);
      });
      if (answer.rows.length > 0) {
        await prove(answer);
      }
      return withoutProof(answer);
    };
    const commit = async () => {
      if (!isProven) {
        throw giveUp();
      }
    };
    const undo = async () => {};
    const ended = await runOnce({ query, commit, undo }, (work) => run(query, work), signal).catch((error) => {
      throw broken ?? error;
    });
    return needsTransaction ? undefined : ended;
  };
}

function withoutProof(answer: Answer): Answer {
  const { columns, types } = answer;
  const isOwn = (_: unknown, index: number) => !columns[index]?.startsWith("fw_");
  return { ...answer, columns: columns.filter(isOwn), types: types.filter(isOwn) };
}
