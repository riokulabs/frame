// Answers a request that came to a server which is not ours, such as one of Node.js or Express.
import type { IncomingMessage, ServerResponse } from "node:http";
import { ConnectionExchange, type Exchange } from "../answer/answer.ts";
import type { TakeTurn } from "./connection-turns.ts";

/** Fits `createServer` of `node:http`, and `use` of Express. */
export type AppListener = (incoming: IncomingMessage, response: ServerResponse, next?: () => void) => void;

interface AppListenerOptions {
  /** Has to answer the exchange, or to cut it. */
  readonly begin: (exchange: Exchange) => void;
  readonly takeTurn: TakeTurn;
  readonly hasAddress: (url: string) => boolean;
  /** In milliseconds, as `ConnectionExchange` has them. */
  readonly limits: { readonly closing: number; readonly taking: number };
}

/** Its connection belongs to the other server, which goes on when the app stops. */
class GuestExchange extends ConnectionExchange {
  override readonly url: string;

  constructor(incoming: IncomingMessage, response: ServerResponse, limits: AppListenerOptions["limits"], url: string) {
    super(incoming, response, limits);
    this.url = url;
  }

  override closeAfterAnswer(): void {}

  /** Node.js has done it already, before it hands on the request. */
  override goOn(): void {}
}

/** Express cuts `url` where the app is mounted, and keeps the whole address beside it. */
function wholeAddress(incoming: IncomingMessage): string {
  const whole = "originalUrl" in incoming ? incoming.originalUrl : undefined;
  return typeof whole === "string" ? whole : (incoming.url ?? "");
}

export function makeListener({ begin, takeTurn, hasAddress, limits }: AppListenerOptions): AppListener {
  return (incoming, response, next) => {
    const url = wholeAddress(incoming);
    if (next !== undefined && !hasAddress(url)) {
      next(); // Nothing of the body was read, and nothing written.
      return;
    }
    if (response.destroyed || response.writableEnded) {
      return; // The caller is gone, or somebody has answered.
    }
    takeTurn(incoming, response, () => begin(new GuestExchange(incoming, response, limits, url)));
  };
}
