// A Request that a program hands in, and the Response that it gets. No connection of ours is behind it.
import type { Readable } from "node:stream";
import { type BodySource, givenBody } from "../request/request.ts";
import { CallerGone } from "./caller-gone.ts";
import { type Answer, type Exchange, isWhole, isWithoutBody, lengthOf } from "./exchange.ts";
import { Hearing } from "./hearing.ts";
import { begunPieces } from "./pieces.ts";

export class RequestExchange implements Exchange {
  readonly #taking: number;
  readonly method: string;
  /** Without the name of the host, as it comes over a connection. */
  readonly url: string;
  readonly rawHeaders: readonly string[];
  readonly incoming: BodySource;
  readonly address: string | undefined;
  readonly #request: Request;
  readonly #gone = new CallerGone();
  readonly hearing = new Hearing();
  readonly #response = Promise.withResolvers<Response>();
  readonly #closed = Promise.withResolvers<void>();
  #hasBegun = false;
  #status: number | undefined;
  #isAnswered = false;
  #isCut = false;
  /** Shows whoever reads the pieces of the answer that something is missing. */
  #breakPieces: (() => void) | undefined;

  /** `taking`: after how many milliseconds an answer is cut of which the program takes nothing. */
  constructor(request: Request, address: string | undefined, taking: number) {
    this.#taking = taking;
    const { host, pathname, search } = new URL(request.url);
    const headers = Object.fromEntries(request.headers);
    headers["host"] ??= host; // A program can leave it out, because the address has it.
    this.method = request.method;
    this.url = `${pathname}${search}`;
    this.rawHeaders = Object.entries(headers).flat();
    this.incoming = givenBody(request, headers);
    this.address = address;
    this.#request = request;
    request.signal.addEventListener("abort", this.#leave, { once: true });
  }

  /** Rejects if there can be none. */
  get response(): Promise<Response> {
    return this.#response.promise;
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

  get closed(): Promise<void> {
    return this.#closed.promise;
  }

  get hasBegun(): boolean {
    return this.#hasBegun;
  }

  get status(): number | undefined {
    return this.#status;
  }

  get isAnswered(): boolean {
    return this.#isAnswered;
  }

  get isCut(): boolean {
    return this.#isCut;
  }

  isOn(): boolean {
    return false;
  }

  goOn(): void {
    this.hearing.waitsForBody(this.incoming);
  }

  closeAfterAnswer(): void {}

  async send({ status, headers: given, body = "" }: Answer): Promise<void> {
    const headers = new Headers();
    for (const [name, value] of Object.entries(given)) {
      for (const one of [value].flat()) {
        headers.append(name, one);
      }
    }
    if (isWhole(body)) {
      for (const [name, value] of Object.entries(lengthOf(status, body))) {
        headers.set(name, value);
      }
      const isEmpty = isWithoutBody(this.method, status) || body.length === 0;
      this.hearing.isWhole(isEmpty ? 0 : Buffer.byteLength(body));
      // As bytes: for a text, a Response adds a type that nobody gave.
      this.#begin(new Response(isEmpty ? null : Buffer.from(body), { status, headers }));
    } else if (isWithoutBody(this.method, status)) {
      this.#begin(new Response(null, { status, headers }));
    } else {
      const { stream, finished } = this.#streamOf(await begunPieces(body, this.signal));
      this.#begin(new Response(stream, { status, headers }));
      await finished;
    }
    this.#isAnswered = true;
    this.#end();
  }

  abort(): void {
    this.#gone.leave();
  }

  cut(): void {
    this.#isCut = true;
    this.#breakPieces?.();
    this.#response.reject(new Error("The app could not give an answer.")); // Does nothing if there is one.
    this.#end();
  }

  #begin(response: Response): void {
    this.hearing.answerBegins();
    this.#hasBegun = true;
    this.#status = response.status;
    this.#response.resolve(response);
  }

  /** The program does not wait any longer. An answer can still be given, but no pieces of one. */
  readonly #leave = (): void => {
    this.#gone.leave();
    this.incoming.destroy();
    this.#breakPieces?.();
    this.#closed.resolve();
  };

  #end(): void {
    this.#request.signal.removeEventListener("abort", this.#leave);
    this.incoming.destroy();
    this.#closed.resolve();
  }

  /** Whoever stops reading ends the work behind it. */
  #streamOf(pieces: Readable): { readonly stream: ReadableStream<Uint8Array>; readonly finished: Promise<void> } {
    const { promise: finished, resolve, reject } = Promise.withResolvers<void>();
    const iterator = pieces.iterator();
    // Whoever wants more always waits for a piece, also while there is none. So nobody takes anything between two of them.
    let late: NodeJS.Timeout | undefined;
    const wait = () => {
      late = setTimeout(() => this.cut(), this.#taking).unref();
    };
    void finished.catch(() => {}).then(() => clearTimeout(late));
    wait();
    const leave = () => {
      this.#gone.leave();
      pieces.destroy();
      reject(this.signal.reason);
    };
    const stream = new ReadableStream<Uint8Array>(
      {
        start: (controller) => {
          this.#breakPieces = () => {
            controller.error(new Error("The answer was broken off."));
            leave();
          };
        },
        async pull(controller) {
          clearTimeout(late);
          try {
            const { done, value } = await iterator.next();
            if (done) {
              controller.close();
              resolve();
            } else {
              controller.enqueue(bytesOf(value));
              wait();
            }
          } catch (error) {
            controller.error(new Error("The answer was broken off.")); // The text of the other one may hold anything.
            pieces.destroy();
            reject(error);
          }
        },
        cancel: leave,
      },
      { highWaterMark: 0 },
    );
    return { stream, finished };
  }
}

function bytesOf(piece: unknown): Uint8Array {
  if (typeof piece !== "string" && !(piece instanceof Uint8Array)) {
    throw new TypeError("A piece of an answer is bytes.");
  }
  return typeof piece === "string" ? Buffer.from(piece) : piece;
}
