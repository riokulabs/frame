// What an edge or a route may answer (RFC 36 rules 29 and 32).
import { isUint8Array } from "node:util/types";
import type { EdgeAnswer } from "@unpublished/contracts";
import { headersOfAll } from "./problem.ts";

/** Checked, so that it can be sent as it is. The names of the headers are in lowercase. */
export interface CheckedAnswer {
  readonly status: number;
  readonly headers: Readonly<Record<string, string | string[]>>;
  readonly body?: string | Uint8Array | AsyncIterable<Uint8Array>;
  readonly route: string;
}
export interface AnswerRules {
  readonly signInCookies: readonly string[];
  /** What a page of another address needs to read the answer. */
  readonly added: Readonly<Record<string, string>>;
  readonly routes: readonly string[];
}

/** With a wrong length, the rest of an answer would be the beginning of the next, which may be for somebody else. */
const onlyHttp = ["content-length", "transfer-encoding", "connection", "keep-alive", "trailer", "upgrade"];

/** Throws for one that cannot be used. A header with a wrong form is left to Node.js, which throws too. Each part is read once, so nothing else is sent than what was checked. */
export function checkAnswer(answer: EdgeAnswer, { signInCookies, added, routes }: AnswerRules): CheckedAnswer {
  const { status, headers: given = {}, body, route } = answer;
  if (!Number.isInteger(status) || status < 200 || status > 599) {
    throw new TypeError("The status of an answer is a whole number from 200 to 599.");
  }
  if (body !== undefined && typeof body !== "string" && !isUint8Array(body) && !(Symbol.asyncIterator in body)) {
    throw new TypeError("The body of an answer is a text, bytes, or pieces that come one after another.");
  }
  const headers = new Map<string, string | string[]>(Object.entries(headersOfAll));
  for (const [written, value] of Object.entries(given)) {
    const name = written.toLowerCase();
    const values = typeof value === "string" ? [value] : [...value];
    checkHeader(name, values, signInCookies);
    headers.set(name, values.length === 1 && values[0] !== undefined ? values[0] : values);
  }
  for (const [name, value] of Object.entries(added)) {
    const earlier = name === "vary" ? headers.get(name) : undefined;
    headers.set(name, earlier === undefined ? value : [earlier, value].flat().join(", "));
  }
  headers.set("x-content-type-options", headersOfAll["x-content-type-options"]);
  return {
    ...{ status, headers: Object.fromEntries(headers) },
    ...(body === undefined ? {} : { body }),
    route: route !== undefined && routes.includes(route) ? route : "other",
  };
}

function checkHeader(name: string, values: readonly string[], signInCookies: readonly string[]): void {
  for (const value of values) {
    if (typeof value !== "string") {
      throw new TypeError(`The header ${name} is no text.`);
    }
  }
  if (onlyHttp.includes(name) || name.startsWith("access-control-")) {
    throw new TypeError(`An answer cannot have the header ${name}.`);
  }
  if (name === "set-cookie" && values.some((value) => signInCookies.includes(nameOfCookie(value)))) {
    throw new TypeError("An answer cannot have the cookie of a sign-in.");
  }
}

/** As a browser sends it back: of `=s=1`, which has no name, it sends `s=1` (RFC 6265bis). */
const nameOfCookie = (value: string) => /^[= \t]*([^=;]*)/u.exec(value)?.[1]?.trim() ?? "";
