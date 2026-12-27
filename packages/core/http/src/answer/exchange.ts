// One request and its answer, however they come: over a connection of our server, or as a Request of a program.
import type { Socket } from "node:net";
import type { BodySource, RawRequest } from "../request/request.ts";
import type { CheckedAnswer } from "./edge-answer.ts";

/** A header with more than one value stands as often as that, such as `set-cookie`. */
export interface Answer extends Omit<CheckedAnswer, "route" | "headers"> {
  readonly headers: Readonly<Record<string, string | string[]>>;
}

export interface Exchange extends RawRequest {
  readonly incoming: BodySource;
  /** The address at the other end. Undefined: the program that handed in the request did not name one that can be used. */
  readonly address: string | undefined;
  /** Aborted when the other side is gone. It is made when somebody reads it, so ask `hasLeft` where that is enough. */
  readonly signal: AbortSignal;
  readonly hasLeft: boolean;
  /** Called at the moment when the other side is gone, and never if it was gone before. */
  onLeft(listener: () => void): void;
  /** Fulfilled when nothing more is sent, whether all of the answer was or not. */
  readonly closed: Promise<void>;
  /** From then on, no other answer can be given. */
  readonly hasBegun: boolean;
  /** Of the answer, once it has begun. If nobody was there any more to get one, it stays undefined. */
  readonly status: number | undefined;
  /** All of the answer was handed over. */
  readonly isAnswered: boolean;
  /** Nobody can be answered any more. */
  readonly isCut: boolean;
  isOn(socket: Socket): boolean;
  /** The other side may send its body now, if it waits for that (`Expect: 100-continue`). */
  goOn(): void;
  /** So that the other side sends nothing more over this connection. */
  closeAfterAnswer(): void;
  /**
   * Finishes when nothing more is needed of the answer. Rejects if the pieces of a body fail: before the first one, another
   * answer can still be sent. After it, `cut` shows the other side that something is missing.
   */
  send(answer: Answer): Promise<void>;
  /** Hears how many bytes an answer has that is sent as a whole, right before that. */
  onWhole(listener: (bytes: number) => void): void;
  /** Ends the work behind it. An answer can still be given. */
  abort(): void;
  cut(): void;
}

export const isWithoutBody = (method: string, status: number): boolean =>
  method === "HEAD" || status === 204 || status === 304;

/** What an answer says of its length, which one in pieces does not know. */
export const lengthOf = (status: number, body: string | Uint8Array): Readonly<Record<string, string>> =>
  status === 204 || status === 304 ? {} : { "content-length": String(Buffer.byteLength(body)) };

/** An answer in pieces, which can last as long as it likes. */
export const isStream = (body: unknown): boolean =>
  body !== undefined && typeof body !== "string" && !(body instanceof Uint8Array);

export const isWhole = (body: NonNullable<Answer["body"]>): body is string | Uint8Array =>
  typeof body === "string" || body instanceof Uint8Array;
