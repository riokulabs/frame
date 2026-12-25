// Asks the server whether it answers, because a full pool does not show that (RFC 16 rule 5).
import { DatabaseError, isFull, type ServerCause } from "../transaction/transaction.ts";
import type { Connection } from "./connect.ts";
import type { SpareConnection } from "./spare.ts";

export interface Said {
  readonly answers: boolean;
  /** What the server said when it cannot be used. */
  readonly cause?: ServerCause | undefined;
}

const countsMs = 1000;
/** Then the connection is given up, so that the next question gets a new one. */
const longestMs = 5000;

/** What an error of a try to connect says about the server. */
export function saidBy(error: unknown): Said {
  const cause = error instanceof DatabaseError ? error.cause : undefined;
  return { answers: isFull(cause), cause };
}

/**
 * One question at a time, over the connection beside the pool. That stays open for the next question: opening one takes
 * several answers, so a slow server would never have the time to say that it is there. The function never throws.
 */
export function questionOver(spare: SpareConnection): () => Promise<Said> {
  let current: Promise<Said> | undefined;

  const askOver = async (connection: Connection) => {
    const limit = setTimeout(connection.breakOff, longestMs);
    try {
      await connection.query("SELECT 1", []);
    } finally {
      clearTimeout(limit);
    }
  };
  const ask = (): Promise<Said> => {
    const { promise, resolve } = Promise.withResolvers<Said>();
    const asked = spare.use(async (connection, isNew) => {
      if (!isNew) {
        await askOver(connection);
      }
      resolve({ answers: true }); // Now, and not only when a connection of its own is closed again.
    });
    asked.catch((error: unknown) => resolve(saidBy(error)));
    return promise;
  };
  const begin = () => {
    const asked = ask();
    const forget = () => {
      if (current === asked) {
        current = undefined;
      }
    };
    void asked.then(({ answers }) => (answers ? setTimeout(forget, countsMs).unref() : forget()));
    return asked;
  };
  return () => {
    current ??= begin();
    return current;
  };
}
