// Asks the server whether it answers, because a full pool does not show that (RFC 16 rule 5).
import { DatabaseError, isFull, type ServerCause } from "../transaction/transaction.ts";
import type { Connection } from "./connect.ts";
import type { Connect } from "./opener.ts";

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
 * One question at a time, over a connection of its own. It stays open for the next question: opening one takes several
 * answers, so a slow server would never have the time to say that it is there.
 */
export function questionOver(connect: Connect) {
  const stop = new AbortController();
  let kept: Connection | undefined;
  let current: Promise<Said> | undefined;

  const askOver = async (connection: Connection) => {
    const limit = setTimeout(connection.breakOff, longestMs);
    try {
      await connection.query("SELECT 1", []);
    } finally {
      clearTimeout(limit);
    }
  };
  const ask = async (): Promise<Said> => {
    try {
      if (kept?.works()) {
        await askOver(kept);
      } else {
        kept = await connect(stop.signal); // This asks the server who it is.
      }
      return { answers: true };
    } catch (error) {
      return saidBy(error);
    }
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
  return {
    /** Never throws. */
    ask(): Promise<Said> {
      current ??= begin();
      return current;
    },
    async close(): Promise<void> {
      stop.abort();
      await kept?.end();
    },
  };
}
