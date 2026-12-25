// Answers a request that came to a server which is not ours, such as one of Node.js or Express.
import type { IncomingMessage, ServerResponse } from "node:http";
import { ConnectionExchange, type Exchange } from "../answer/answer.ts";

/** Fits `createServer` of `node:http`, and `use` of Express. */
export type AppListener = (incoming: IncomingMessage, response: ServerResponse, next?: () => void) => void;

interface AppListenerOptions {
  /** Has to answer the exchange, or to cut it. */
  readonly begin: (exchange: Exchange) => void;
  readonly hasAddress: (url: string) => boolean;
  /** How long a connection stays half open if its body was not read to the end, in milliseconds. */
  readonly closing: number;
}

/** Its connection belongs to the other server, which goes on when the app stops. */
class GuestExchange extends ConnectionExchange {
  override readonly url: string;

  constructor(incoming: IncomingMessage, response: ServerResponse, closing: number, url: string) {
    super(incoming, response, closing);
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

export function makeListener({ begin, hasAddress, closing }: AppListenerOptions): AppListener {
  return (incoming, response, next) => {
    const url = wholeAddress(incoming);
    if (next !== undefined && !hasAddress(url)) {
      next(); // Nothing of the body was read, and nothing written.
      return;
    }
    if (response.destroyed || response.writableEnded) {
      return; // The caller is gone, or somebody has answered.
    }
    begin(new GuestExchange(incoming, response, closing, url));
  };
}
