// A request over a connection of our server. It is answered so that nothing of it runs into the next.
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Socket } from "node:net";
import { pipeline } from "node:stream/promises";
import { type Answer, type Exchange, isWhole, isWithoutBody, lengthOf } from "./exchange.ts";
import { begunPieces } from "./pieces.ts";

export class ConnectionExchange implements Exchange {
  readonly method: string;
  readonly url: string;
  readonly rawHeaders: readonly string[];
  readonly incoming: IncomingMessage;
  readonly closed: Promise<void>;
  readonly #response: ServerResponse;
  readonly #closing: number;
  readonly #gone = new AbortController();

  /** `closing`: how long a connection stays half open if its body was not read to the end, in milliseconds. */
  constructor(incoming: IncomingMessage, response: ServerResponse, closing: number) {
    this.method = incoming.method ?? "";
    this.url = incoming.url ?? "";
    this.rawHeaders = incoming.rawHeaders;
    this.incoming = incoming;
    this.#response = response;
    this.#closing = closing;
    this.closed = new Promise((resolve) => {
      response.once("close", () => {
        if (!response.writableFinished) {
          this.#gone.abort();
        }
        resolve();
      });
    });
  }

  /** Without an address, the connection is gone. All of those count as one sender. */
  get address(): string {
    return this.incoming.socket.remoteAddress ?? "";
  }

  get signal(): AbortSignal {
    return this.#gone.signal;
  }

  get hasBegun(): boolean {
    return this.#response.headersSent;
  }

  get isAnswered(): boolean {
    return this.#response.writableEnded;
  }

  get isCut(): boolean {
    return this.#response.destroyed;
  }

  isOn(socket: Socket): boolean {
    return this.incoming.socket === socket;
  }

  goOn(): void {
    if (this.incoming.headers.expect?.toLowerCase() === "100-continue" && !this.hasBegun) {
      this.#response.writeContinue();
    }
  }

  closeAfterAnswer(): void {
    if (!this.hasBegun) {
      this.#response.setHeader("connection", "close");
    }
  }

  async send({ status, headers, body = "" }: Answer): Promise<void> {
    const { incoming } = this;
    const response = this.#response;
    const begin = (more: Readonly<Record<string, string>>) =>
      response.writeHead(status, { ...headers, ...more, ...(incoming.complete ? {} : { connection: "close" }) });
    const isEmpty = isWithoutBody(this.method, status);
    if (isWhole(body)) {
      begin(lengthOf(status, body));
    } else if (isEmpty) {
      begin({});
    } else {
      const pieces = await begunPieces(body, this.signal);
      begin({});
      await pipeline(pieces, response, { end: false });
    }
    if (!incoming.complete) {
      this.#closeSoon();
    }
    response.end(isWhole(body) && !isEmpty ? body : undefined);
  }

  abort(): void {
    this.#gone.abort();
  }

  cut(): void {
    this.#response.destroy();
  }

  /**
   * Reads no more, and ends only this side of the connection. If it closed at once, a program that is still sending would
   * often see a broken connection in place of the answer. By itself, Node.js would do that, or read on without a limit.
   */
  #closeSoon(): void {
    const { incoming } = this;
    const { socket } = incoming;
    incoming.read(); // From here on, Node.js takes the body for one that somebody reads, and waits.
    socket.destroySoon = () => {
      socket.end();
      const timer = setTimeout(() => socket.destroy(), this.#closing);
      socket.once("close", () => clearTimeout(timer));
    };
  }
}
