// Sends an answer, and leaves the connection so that nothing of this request runs into the next (RFC 36 rules 10 and 29).
import { once } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { CheckedAnswer } from "./edge-answer.ts";

export interface Exchange {
  readonly incoming: IncomingMessage;
  readonly response: ServerResponse;
  /** Aborted when the other side is gone. */
  readonly signal: AbortSignal;
  /** How long a connection stays half open if its body was not read to the end, in milliseconds. */
  readonly closing: number;
}

/** A header with more than one value stands as often as that, such as `set-cookie`. */
interface Answer extends Omit<CheckedAnswer, "route" | "headers"> {
  readonly headers: Readonly<Record<string, string | string[]>>;
}

/**
 * Finishes when nothing more is needed of the answer. Rejects if the pieces of a body fail: before the first
 * one, another answer can still be sent. After it, the connection was cut, so the other side sees that something is missing.
 */
export async function transmit(exchange: Exchange, answer: Answer): Promise<void> {
  const { incoming, response, signal } = exchange;
  const { status, headers, body = "" } = answer;
  const isWhole = typeof body === "string" || body instanceof Uint8Array;
  const begin = (more: Readonly<Record<string, string>>) =>
    response.writeHead(status, { ...headers, ...more, ...(incoming.complete ? {} : { connection: "close" }) });
  const isWithoutBody = incoming.method === "HEAD" || status === 204 || status === 304;

  if (isWhole) {
    begin(status === 204 || status === 304 ? {} : { "content-length": String(Buffer.byteLength(body)) });
  } else if (isWithoutBody) {
    begin({});
  } else {
    const pieces = Readable.from(body);
    try {
      await once(pieces, "readable", { signal });
    } catch (error) {
      pieces.destroy();
      throw error;
    }
    begin({});
    await pipeline(pieces, response, { end: false });
  }
  if (!incoming.complete) {
    closeSoon(exchange);
  }
  response.end(isWhole && !isWithoutBody ? body : undefined);
}

/**
 * Reads no more, and ends only this side of the connection. If it closed at once, a program that is still sending would
 * often see a broken connection in place of the answer. By itself, Node.js would do that, or read on without a limit.
 */
function closeSoon({ incoming, closing }: Exchange): void {
  const { socket } = incoming;
  incoming.read(); // From here on, Node.js takes the body for one that somebody reads, and waits.
  socket.destroySoon = () => {
    socket.end();
    const timer = setTimeout(() => socket.destroy(), closing);
    socket.once("close", () => clearTimeout(timer));
  };
}
