// Of one connection, one answer is worked on at a time. A program may send its next requests before it has the answer, and
// the answers have to come in the same order. Were they all begun, whoever opens a stream could send thousands behind it,
// and each would keep its place among the requests in progress for as long as the stream lasts.
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Socket } from "node:net";

/** A fast proxy can have the end of an answer before the server hears that it was sent. Nobody needs more than that. */
const mostWaiting = 2;

interface TurnOptions {
  /** In milliseconds, for a request with a body: nobody reads that yet, so the server would not notice that the caller left. */
  readonly waiting: number;
  readonly isStopping: () => boolean;
}
/** Calls `begin` when all answers before this one are over, or never. */
export type TakeTurn = (incoming: IncomingMessage, response: ServerResponse, begin: () => void) => void;

export function makeTurns({ waiting, isStopping }: TurnOptions): TakeTurn {
  const waitingOn = new WeakMap<Socket, number>();
  return ({ socket, headers }, response, begin) => {
    // Node.js gives an answer its connection once all before it are over, whoever gives those.
    if (response.socket !== null) {
      begin();
      return;
    }
    const count = (waitingOn.get(socket) ?? 0) + 1;
    waitingOn.set(socket, count);
    if (count > mostWaiting) {
      socket.destroy(); // A refusal would have to wait too.
      return;
    }
    const hasBody = headers["transfer-encoding"] !== undefined || Number(headers["content-length"] ?? 0) > 0;
    const late = hasBody ? setTimeout(() => socket.destroy(), waiting).unref() : undefined;
    const leave = () => {
      clearTimeout(late);
      waitingOn.set(socket, (waitingOn.get(socket) ?? 1) - 1);
    };
    response.once("close", leave);
    response.once("socket", () => {
      response.off("close", leave);
      leave();
      if (isStopping()) {
        socket.destroySoon();
        return;
      }
      // Node.js is still handing the connection over, so nothing may be answered yet.
      queueMicrotask(() => {
        if (!response.destroyed) {
          begin();
        }
      });
    });
  };
}
