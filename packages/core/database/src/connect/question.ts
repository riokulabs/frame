// Asks the server whether it answers, because a full pool does not show that (RFC 16 rule 5).
import { DatabaseError, isFull, type ServerCause } from "../transaction/transaction.ts";
import type { Connection } from "./connect.ts";

export type Connect = (signal: AbortSignal) => Promise<Connection>;

export interface Said {
  readonly answers: boolean;
  /** What the server said when it cannot be used. */
  readonly cause?: ServerCause | undefined;
}

const countsMs = 1000;

interface Asked {
  readonly said: Promise<Said>;
  readonly stop: AbortController;
  askers: number;
  isOver: boolean;
}

/** One question at a time, over a connection of its own that is closed again. */
export function questionOver(connect: Connect) {
  let current: Asked | undefined;
  let closing: Promise<void> = Promise.resolve();

  const forget = (asked: Asked) => {
    if (current === asked) {
      current = undefined;
    }
  };
  const ask = async (signal: AbortSignal): Promise<Said> => {
    try {
      closing = (await connect(signal)).end();
      return { answers: true };
    } catch (error) {
      const cause = error instanceof DatabaseError ? error.cause : undefined;
      return { answers: isFull(cause), cause };
    }
  };
  const begin = (): Asked => {
    const stop = new AbortController();
    const asked: Asked = { said: ask(stop.signal), stop, askers: 0, isOver: false };
    void asked.said.then(({ answers }) => {
      asked.isOver = true;
      if (answers) {
        setTimeout(forget, countsMs, asked).unref();
      } else {
        forget(asked);
      }
    });
    return asked;
  };
  return {
    /** Never throws. When `signal` is aborted, this one does not wait any longer, and the last one ends the question. */
    ask(signal: AbortSignal): Promise<Said> {
      current ??= begin();
      const asked = current;
      asked.askers += 1;
      const leave = () => {
        asked.askers -= 1;
        if (asked.askers === 0 && !asked.isOver) {
          asked.stop.abort();
          forget(asked);
        }
      };
      signal.addEventListener("abort", leave, { once: true });
      return asked.said;
    },
    /** When the connection of the last question is closed. */
    closed: () => closing,
  };
}
