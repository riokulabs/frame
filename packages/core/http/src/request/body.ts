// Reads the body of a request, only when somebody asks for it, and never more than is allowed (RFC 36 rules 10 and 11).
import type { IncomingHttpHeaders } from "node:http";
import type { Readable } from "node:stream";
import { type EdgeRequest, readJson } from "@unpublished/contracts";

/** A request of Node.js is one. */
export type BodySource = Readable & { readonly headers: IncomingHttpHeaders };
export interface BodyLimits {
  /** `core.bodyLimit`. */
  readonly bytes: number;
  /** From the moment that somebody asks for the body until all of it is there. */
  readonly milliseconds: number;
}
/** Both give the same answer each time. */
export type Body = Pick<EdgeRequest, "bytes" | "json">;

/** `message` names the place, and never what stands there. */
export class BodyError extends Error {
  readonly code: "request.invalid" | "request.too_large" | "request.too_slow";

  constructor(code: BodyError["code"], message: string) {
    super(message);
    this.code = code;
  }
}

const mostLevels = 20;
const firstPiece = 65_536;
const jsonType = /^application\/(?:[\w!#$&^.+-]+\+)?json[ \t]*(?:;[ \t]*charset=(?:utf-8|"utf-8")[ \t]*)?$/iu;
const reasons = {
  encoding: "This is not UTF-8.",
  syntax: "This is not JSON.",
  depth: `More than ${mostLevels} lists and objects are inside each other.`,
};

/** `goOn` tells the other side to send the body, if it waits for that (`Expect: 100-continue`). */
export function bodyOf(request: BodySource, limits: BodyLimits, goOn?: () => void): Body {
  const bytes = once(() => readBytes(request, limits, goOn));
  const json = once(async () => {
    checkType(request);
    return parsed(await bytes());
  });
  return { bytes, json };
}

/** An edge that asks and does not wait for the answer must not end the process with a refusal. */
function once<T>(work: () => Promise<T>): () => Promise<T> {
  let result: Promise<T> | undefined;
  return () => {
    if (result === undefined) {
      result = work();
      result.catch(() => {});
    }
    return result;
  };
}

function checkType({ headers }: BodySource): void {
  if (!jsonType.test(headers["content-type"] ?? "")) {
    throw new BodyError("request.invalid", 'Header content-type: expected "application/json", in UTF-8.');
  }
  if (headers["content-encoding"] !== undefined) {
    throw new BodyError("request.invalid", "Header content-encoding: send the body as it is, not compressed.");
  }
}

function parsed(bytes: Uint8Array): unknown {
  const read = readJson(bytes, mostLevels, "value");
  if (!read.ok) {
    throw new BodyError("request.invalid", `Body, line ${read.line}, column ${read.column}: ${reasons[read.reason]}`);
  }
  const [twice] = read.repeatedAt;
  if (twice !== undefined) {
    const message = `Body, line ${twice.line}, column ${twice.column}: This name stands twice in its object.`;
    throw new BodyError("request.invalid", message);
  }
  return read.value;
}

/** Rejects at once when it is clear that the body cannot be taken, and then reads no more. */
function readBytes(request: BodySource, limits: BodyLimits, goOn?: () => void): Promise<Uint8Array> {
  const tooLarge = () => new BodyError("request.too_large", `The body has more than ${limits.bytes} bytes.`);
  const used = () =>
    Object.assign(new TypeError("The body of this request was read already. Put the app before what reads it."), {
      code: "request.body_used",
    });
  const broken = () => new BodyError("request.invalid", "The body ended before all of it was there.");
  return new Promise((resolve, reject) => {
    if (request.readableDidRead) {
      reject(used()); // By the program that handed in the request. It would never end again.
      return;
    }
    if (request.readableEnded) {
      resolve(new Uint8Array()); // Read before as well, and there was nothing in it.
      return;
    }
    if (Number(request.headers["content-length"] ?? 0) > limits.bytes) {
      reject(tooLarge());
      return;
    }
    if (request.destroyed && !request.readableEnded) {
      reject(broken()); // It would tell nobody any more.
      return;
    }
    const pieces = new Pieces(limits.bytes);
    const stop = (): void => {
      clearTimeout(timer);
      request.off("data", take).off("end", end).off("close", fail);
    };
    const refuse = (error: BodyError): void => {
      stop();
      request.pause();
      reject(error);
    };
    const take = (piece: Buffer): void => {
      if (!pieces.add(piece)) {
        refuse(tooLarge());
      }
    };
    const end = (): void => {
      stop();
      resolve(pieces.all());
    };
    const fail = (): void => refuse(broken());
    const late = () => refuse(new BodyError("request.too_slow", "The body did not come in time."));
    const timer = setTimeout(late, limits.milliseconds);
    request.on("data", take).on("end", end).on("close", fail);
    goOn?.();
  });
}

/** One growing place for all of them. A list would need 100 times the memory for a body in pieces of one byte. */
class Pieces {
  readonly #most: number;
  #room: Buffer;
  #length = 0;

  constructor(most: number) {
    this.#most = most;
    this.#room = Buffer.allocUnsafeSlow(Math.min(firstPiece, most));
  }

  add(piece: Buffer): boolean {
    const length = this.#length + piece.length;
    if (length > this.#most) {
      return false;
    }
    if (length > this.#room.length) {
      const larger = Buffer.allocUnsafeSlow(Math.min(Math.max(length, this.#room.length * 2), this.#most));
      this.#room.copy(larger, 0, 0, this.#length);
      this.#room = larger;
    }
    piece.copy(this.#room, this.#length);
    this.#length = length;
    return true;
  }

  /** A copy: behind the body, the memory still holds what was there before, such as the body of somebody else. */
  all(): Uint8Array {
    return new Uint8Array(this.#room.subarray(0, this.#length));
  }
}
