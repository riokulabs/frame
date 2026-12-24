// Sends a request over a connection, and reads the whole answer (RFC 48 rules 27 to 31).
import { request as httpRequest, type IncomingMessage } from "node:http";
import type { Socket } from "node:net";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { type CallAnswer, CallError } from "@unpublished/contracts";
import { Failed } from "./failed.ts";

/** Packed and unpacked. */
const mostBytes = 5_000_000;

export interface Outgoing {
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Buffer | undefined;
}

export async function exchange(socket: Socket, outgoing: Outgoing, server: string): Promise<CallAnswer> {
  const response = await answerTo(socket, outgoing);
  const received = await bytesOf(response);
  const bytes = await unpacked(received, response.headers["content-encoding"]?.toLowerCase());
  const text = () => new TextDecoder().decode(bytes);
  return {
    status: response.statusCode ?? 0,
    headers: { ...response.headers } as CallAnswer["headers"],
    bytes,
    text,
    json: () => {
      try {
        return JSON.parse(text());
      } catch {
        // Its message shows the beginning of the text.
        throw new CallError("call.failed", server, "unreadable");
      }
    },
  };
}

function answerTo(socket: Socket, { body, ...outgoing }: Outgoing): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const brokenOff = () => reject(new Failed("broken_off"));
    // `Host` is among the headers. With a connection of our own, there is no agent, and so no proxy.
    // Whoever answers with another protocol is cut off by Node.js.
    const request = httpRequest({ ...outgoing, setHost: false, createConnection: () => socket });
    request.once("response", resolve);
    request.on("error", brokenOff);
    request.once("close", brokenOff);
    request.end(body);
  });
}

async function bytesOf(response: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of response) {
      size += chunk.length;
      if (size > mostBytes) {
        break;
      }
      chunks.push(chunk);
    }
  } catch {
    throw new Failed("broken_off");
  }
  if (size > mostBytes) {
    throw new Failed("too_large");
  }
  return Buffer.concat(chunks);
}

const unpack = promisify(gunzip);

async function unpacked(received: Buffer, packing = "identity"): Promise<Uint8Array> {
  // An answer to `HEAD` names the packing of what it leaves out.
  if (received.length === 0 || packing === "identity") {
    return alone(received);
  }
  if (packing !== "gzip" && packing !== "x-gzip") {
    throw new Failed("unreadable");
  }
  try {
    return alone(await unpack(received, { maxOutputLength: mostBytes }));
  } catch (error) {
    const isTooLarge = error instanceof RangeError && Reflect.get(error, "code") === "ERR_BUFFER_TOO_LARGE";
    throw new Failed(isTooLarge ? "too_large" : "unreadable");
  }
}

/** A small `Buffer` lies in memory that others use too, and whoever has it could read theirs. */
const alone = (bytes: Buffer): Uint8Array => new Uint8Array(bytes);
