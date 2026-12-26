// Calls an address of an app under test, as a member or as somebody who is not signed in (RFC 33 rules 53 to 62).
import { isUtf8 } from "node:buffer";
import type { OpenApp } from "@unpublished/runtime";
import type { Hear } from "./heard.ts";

export interface CallOptions {
  readonly headers?: Readonly<Record<string, string>>;
  /** A text or bytes are sent as they are, and any other value as JSON. */
  readonly body?: unknown;
  /** The address of the sender, for what is counted for each. */
  readonly from?: string;
}
export interface SignedOptions extends CallOptions {
  /** Signed for the signed route at this address, at the time of the test. `headers` can say its ID. */
  readonly signed?: true;
}
type Call<Options> = (address: `/${string}`, options?: Options) => Promise<Response>;

/**
 * An address begins with `/`, and can have a query. The answer is the one that a program outside would get, so a refusal is
 * an answer too, and is not thrown.
 */
export interface TestCaller<Options = CallOptions> {
  readonly get: (address: `/${string}`, options?: Omit<CallOptions, "body">) => Promise<Response>;
  readonly query: Call<Options>;
  readonly post: Call<Options>;
  readonly put: Call<Options>;
  readonly patch: Call<Options>;
  readonly delete: Call<Options>;
}

interface Asks {
  readonly workspaceId: string;
  /** Absent for a stranger. */
  readonly member?: string;
}
/** What the kit has opened: the app, and the address at which it thinks it stands. */
export interface Reached extends Pick<OpenApp, "fetch"> {
  readonly origin: string;
}

/** One of those that are kept for examples, so it belongs to nobody. */
const usualSender = "192.0.2.1";
const identifying = ["authorization", "cookie"];

export const isAddress = (text: unknown): text is `/${string}` => typeof text === "string" && text.startsWith("/");

/** `heard` tells whoever runs the tests that a call begins and ends. */
export function callerFor({ fetch, origin }: Reached, asks: Asks, heard: Hear): TestCaller<SignedOptions> {
  const call =
    (method: string): Call<SignedOptions> =>
    async (address, { headers = {}, body, from = usualSender, signed = false } = {}) => {
      if (!isAddress(address)) {
        throw new TypeError(
          `An address of the app begins with "/", such as "/projects". This one does not: ${address}`,
        );
      }
      const named = asks.member === undefined ? undefined : Object.keys(headers).find(isIdentifying);
      if (named !== undefined) {
        throw new TypeError(`A member is signed in already, so the header ${named} cannot stand here. Use stranger.`);
      }
      if (signed && asks.member !== undefined) {
        throw new TypeError("Another program signs its messages, and no member. Use stranger.");
      }
      const request = new Request(new URL(`${origin}${address}`), { method, ...sentAs(headers, body) });
      const sent = { address, headers, ...(body !== undefined && { body: shownBody(body) }) };
      const name = `${method} ${address.replace(/\?.*$/s, "")}`;
      return heard({ kind: "address", name, sent }, () => fetch(request, { ...asks, from, isSigned: signed }), copyOf);
    };
  return {
    get: call("GET"),
    query: call("QUERY"),
    post: call("POST"),
    put: call("PUT"),
    patch: call("PATCH"),
    delete: call("DELETE"),
  };
}

/** Bytes as the text that they are, so that a secret in them is found and hidden like every other one. */
function shownBody(body: unknown): unknown {
  if (body instanceof ArrayBuffer) {
    return textOrBytes(Buffer.from(body));
  }
  return ArrayBuffer.isView(body) ? textOrBytes(Buffer.from(body.buffer, body.byteOffset, body.byteLength)) : body;
}
const textOrBytes = (bytes: Buffer) => (isUtf8(bytes) ? bytes.toString() : { bytes: bytes.toString("base64") });

/** Taken before the test has the answer, so it does not matter whether the test reads it. */
async function copyOf(answer: Response): Promise<unknown> {
  const type = answer.headers.get("content-type");
  const head = { status: answer.status, type };
  if (answer.body === null) {
    return head;
  }
  if (!answer.headers.has("content-length")) {
    return { ...head, inPieces: true }; // It may have no end.
  }
  return { ...head, body: bodyIn(Buffer.from(await answer.clone().arrayBuffer()), type ?? "") };
}

function bodyIn(bytes: Buffer, type: string): unknown {
  const text = textOrBytes(bytes);
  if (typeof text !== "string" || !/^application\/(?:[\w.-]+\+)?json\b/i.test(type)) {
    return text;
  }
  try {
    const json = JSON.parse(text);
    if (/^application\/problem\+json\b/i.test(type) && typeof json === "object" && json !== null) {
      const { request: _, ...error } = json; // Each request has another number.
      return error;
    }
    return json;
  } catch {
    return text;
  }
}

const isIdentifying = (name: string) => identifying.includes(name.toLowerCase());

function sentAs(given: Readonly<Record<string, string>>, body: unknown): Pick<RequestInit, "headers" | "body"> {
  const headers = new Headers(given);
  const bytes = bytesIn(body);
  if (body === undefined || bytes !== undefined) {
    return { headers, ...(bytes && { body: bytes }) };
  }
  if (!headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  return { headers, body: Buffer.from(JSON.stringify(body)) };
}

/** Of a text too: for that, a Request adds a type that nobody gave. */
function bytesIn(body: unknown): Buffer<ArrayBuffer> | undefined {
  if (typeof body === "string") {
    return Buffer.from(body);
  }
  if (ArrayBuffer.isView(body)) {
    return Buffer.from(new Uint8Array(body.buffer, body.byteOffset, body.byteLength));
  }
  return body instanceof ArrayBuffer ? Buffer.from(new Uint8Array(body)) : undefined;
}
