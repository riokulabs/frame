// A request over a connection of our server. It is answered so that nothing of it runs into the next.
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Socket } from "node:net";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { CallerGone } from "./caller-gone.ts";
import { type Answer, type Exchange, isWhole, isWithoutBody, lengthOf } from "./exchange.ts";
import { Hearing } from "./hearing.ts";
import { begunPieces } from "./pieces.ts";

/** A large answer goes out in parts of this size. */
const partBytes = 16_384;
/** So often within the time it is looked whether the other side takes something. */
const looks = 6;

const isSmallBody = (body: NonNullable<Answer["body"]>) => isWhole(body) && Buffer.byteLength(body) <= partBytes;

/** Any piece that is not larger goes on as it came. */
const inSmallParts = () =>
  new Transform({
    objectMode: true,
    transform(piece: unknown, _, done) {
      const large = typeof piece === "string" ? Buffer.from(piece) : piece;
      if (large instanceof Uint8Array && large.length > partBytes) {
        for (let from = 0; from < large.length; from += partBytes) {
          this.push(large.subarray(from, from + partBytes));
        }
        done();
      } else {
        done(null, piece);
      }
    },
  });

export class ConnectionExchange implements Exchange {
  readonly method: string;
  readonly url: string;
  readonly rawHeaders: readonly string[];
  readonly incoming: IncomingMessage;
  readonly closed: Promise<void>;
  readonly #response: ServerResponse;
  readonly #closing: number;
  readonly #taking: number;
  /** All of a large answer was handed over, and goes out part by part. */
  #isGiven = false;
  #isClosed = false;
  /** Of the answer that had begun when the connection was closed. */
  #lastStatus: number | undefined;
  readonly #gone = new CallerGone();
  readonly hearing = new Hearing();

  /**
   * In milliseconds, `closing`: how long a connection stays half open if its body was not read to the end. `taking`: after
   * how long an answer is cut of which the other side takes nothing.
   */
  constructor(
    incoming: IncomingMessage,
    response: ServerResponse,
    { closing, taking }: { readonly closing: number; readonly taking: number },
  ) {
    this.method = incoming.method ?? "";
    this.url = incoming.url ?? "";
    this.rawHeaders = incoming.rawHeaders;
    this.incoming = incoming;
    this.#response = response;
    this.#closing = closing;
    this.#taking = taking;
    this.closed = new Promise((resolve) => {
      response.once("close", () => {
        this.#lastStatus = this.status;
        this.#isClosed = true;
        if (!response.writableFinished) {
          this.#gone.leave();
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

  get hasLeft(): boolean {
    return this.#gone.hasLeft;
  }

  onLeft(listener: () => void): void {
    this.#gone.onLeft(listener);
  }

  get hasBegun(): boolean {
    return this.#response.headersSent;
  }

  get status(): number | undefined {
    if (this.#isClosed) {
      return this.#lastStatus; // An answer can still be given then, but nobody gets it.
    }
    return this.hasBegun ? this.#response.statusCode : undefined;
  }

  get isAnswered(): boolean {
    return this.#isGiven || this.#response.writableEnded;
  }

  get isCut(): boolean {
    return this.#response.destroyed;
  }

  isOn(socket: Socket): boolean {
    return this.incoming.socket === socket;
  }

  goOn(): void {
    this.hearing.waitsForBody(this.incoming);
    if (this.incoming.headers.expect?.toLowerCase() === "100-continue" && !this.hasBegun) {
      this.#response.writeContinue();
    }
  }

  closeAfterAnswer(): void {
    if (this.hasBegun) {
      // Its headers did not say so. The other side could leave the connection open, and a stop would wait for that.
      this.#response.once("finish", () => this.incoming.socket.destroySoon());
    } else {
      this.#response.setHeader("connection", "close");
    }
  }

  async send({ status, headers, body = "" }: Answer): Promise<void> {
    const { incoming } = this;
    const response = this.#response;
    const begin = (more: Readonly<Record<string, string>>) => {
      this.hearing.answerBegins();
      response.writeHead(status, { ...headers, ...more, ...(incoming.complete ? {} : { connection: "close" }) });
    };
    const isEmpty = isWithoutBody(this.method, status);
    const isSmall = isEmpty || isSmallBody(body);
    if (!isSmall) {
      this.#watch();
    }
    if (isWhole(body)) {
      this.hearing.isWhole(isEmpty ? 0 : Buffer.byteLength(body));
      begin(lengthOf(status, body));
    } else if (isEmpty) {
      begin({});
    } else {
      const pieces = await begunPieces(body, this.signal);
      begin({});
      await pipeline(pieces, inSmallParts(), response, { end: false });
    }
    if (!incoming.complete) {
      this.#closeSoon();
    }
    if (isWhole(body) && !isSmall) {
      this.#isGiven = true;
      void this.#sendInParts(Buffer.from(body));
    } else {
      response.end(isWhole(body) && !isEmpty ? body : undefined);
      this.#watchIfWaiting(isSmall);
    }
  }

  /** Nearly always, the system has taken all of a small answer by now, and nobody has to be watched. */
  #watchIfWaiting(isSmall: boolean): void {
    if (isSmall && this.#response.writableLength > 0) {
      this.#watch();
    }
  }

  /** In one piece, nobody could see whether the other side takes any of it. */
  async #sendInParts(body: Buffer): Promise<void> {
    const response = this.#response;
    for (let from = 0; from < body.length && !response.destroyed; from += partBytes) {
      await new Promise<unknown>((done) => response.write(body.subarray(from, from + partBytes), done));
    }
    response.end();
  }

  /**
   * A stream that has nothing to send is left alone: then nothing waits for the other side. What the other side takes shows
   * here only once the system has room for more, which can be after a megabyte. So the time has to be long enough for
   * that, or somebody who reads slowly is cut although they take something all the time.
   */
  #watch(): void {
    if (this.#isClosed) {
      return; // Whoever asked has left. That is not said again, so the timer would never end, and hold all of the request.
    }
    const response = this.#response;
    const { socket } = this.incoming;
    const eachMs = Math.ceil(this.#taking / looks);
    let [takenBefore, quiet] = [-1, 0];
    const timer = setInterval(() => {
      const waiting = response.writableLength;
      const taken = socket.bytesWritten - waiting;
      quiet = waiting > 0 && taken === takenBefore ? quiet + 1 : 0;
      takenBefore = taken;
      if (quiet >= looks) {
        this.cut();
      }
    }, eachMs).unref();
    response.once("close", () => clearInterval(timer));
  }

  abort(): void {
    this.#gone.leave();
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
