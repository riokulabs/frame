// What stands before the body of a request, read in one way only (RFC 36 rules 7, 23 and 27).
import { type Address, readAddress } from "./address.ts";

export { type Body, BodyError, type BodyLimits, bodyOf } from "./body.ts";
export { isProxy, proxiesOf, senderOf } from "./sender.ts";

/** As Node.js gives it. `rawHeaders` has each name and then its value, and also what `headers` leaves out. */
export interface RawRequest {
  readonly method: string;
  readonly url: string;
  readonly rawHeaders: readonly string[];
}
export interface ReadRequest extends Address {
  readonly method: string;
  /** For an edge, by their names in lowercase: without those that say who asks, from which address, and for which workspace. */
  readonly headers: Readonly<Record<string, string>>;
  /** All of them, for the checks. */
  readonly received: ReadonlyMap<string, string>;
  /** Each cookie as it came, also one that stands twice. Whoever asks for a sign-in takes it from here (rules 18 and 22). */
  readonly cookies: readonly (readonly [name: string, value: string])[];
  /** The token, if there is one. */
  readonly bearer?: string;
}
export type RequestRead =
  | { readonly ok: true; readonly request: ReadRequest }
  | { readonly ok: false; readonly code: "request.invalid"; readonly where: string };

/** Of two, one program takes the first and another one the last. */
const onlyOnce = ["host", "authorization", "content-type", "idempotency-key", "if-match", "origin", "x-workspace"];
/** Behind a proxy, each of the last three can hold the address of the sender (RFC 47 rule 8). */
const notForEdges = ["cookie", "authorization", "x-workspace", "x-forwarded-for", "forwarded", "x-real-ip"];

export function readRequest({ method, url, rawHeaders }: RawRequest): RequestRead {
  const refused = (where: string) => ({ ok: false, code: "request.invalid", where }) as const;
  const received = new Map<string, string>();
  for (let index = 0; index < rawHeaders.length; index += 2) {
    const [written = "", value = ""] = rawHeaders.slice(index, index + 2);
    const name = written.toLowerCase();
    const earlier = received.get(name);
    if (earlier !== undefined && onlyOnce.includes(name)) {
      return refused(`header ${name}`);
    }
    // Any other header that stands twice is one list (RFC 9110 section 5.3).
    received.set(name, earlier === undefined ? value : `${earlier}${name === "cookie" ? ";" : ","} ${value}`);
  }
  const address = readAddress(url);
  if (!address.ok) {
    return refused(address.where);
  }
  const headers: Record<string, string> = Object.create(null);
  for (const [name, value] of received) {
    if (!notForEdges.includes(name)) {
      headers[name] = value;
    }
  }
  const { path, query } = address;
  const bearer = /^bearer +(?<token>[\w.~+/-]+=*)$/iu.exec(received.get("authorization") ?? "")?.groups?.token;
  return {
    ok: true,
    request: {
      method,
      path,
      query,
      headers,
      received,
      cookies: cookiesIn(received.get("cookie") ?? ""),
      ...(bearer === undefined ? {} : { bearer }),
    },
  };
}

/** One without a `=` has no name, as a browser means it (RFC 6265bis). */
const cookiesIn = (text: string): ReadRequest["cookies"] =>
  text
    .split(";")
    .map(withoutSpaces)
    .filter((one) => one !== "")
    .map((one) => {
      const end = one.indexOf("=");
      return [withoutSpaces(one.slice(0, Math.max(end, 0))), withoutSpaces(one.slice(end + 1))];
    });

/**
 * Takes away spaces and tabs at both ends, and nothing else. `trim` would make `__Host-s` out of a name with another
 * space ahead, and a browser lets any neighbouring host set that one.
 */
function withoutSpaces(text: string): string {
  const isSpace = (index: number) => text[index] === " " || text[index] === "\t";
  let [start, end] = [0, text.length];
  while (start < end && isSpace(start)) {
    start += 1;
  }
  while (end > start && isSpace(end - 1)) {
    end -= 1;
  }
  return text.slice(start, end);
}
