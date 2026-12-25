// What an edge or a route may answer (RFC 36 rules 29 and 32).
import { validateHeaderName, validateHeaderValue } from "node:http";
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

/** An answer that cannot be sent as its author wrote it. Both texts can stand in the log: they hold nothing of the answer. */
export class RefusedAnswer extends TypeError {
  /** Behind the name of whatever gave it, such as "gave an answer with the header content-length". */
  readonly what: string;
  readonly fix: string;

  constructor(what: string, fix: string) {
    super(`This code ${what}. The fix: ${fix}`);
    this.what = what;
    this.fix = fix;
  }
}

/** Throws a `RefusedAnswer` for one that cannot be used. Each part is read once, so nothing else is sent than what was checked. */
export function checkAnswer(answer: EdgeAnswer, { signInCookies, added, routes }: AnswerRules): CheckedAnswer {
  const { status, headers: given = {}, body, route } = answer;
  if (!Number.isInteger(status) || status < 200 || status > 599) {
    throw new RefusedAnswer(
      "gave an answer whose status is no whole number from 200 to 599",
      "take a status such as 200, 201 or 404.",
    );
  }
  if (body !== undefined && typeof body !== "string" && !isUint8Array(body) && !(Symbol.asyncIterator in body)) {
    throw new RefusedAnswer(
      "gave an answer whose body cannot be sent",
      "give a text, bytes, or pieces that come one after another.",
    );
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
      throw new RefusedAnswer("gave an answer with a header that is no text", "write each header as a text.");
    }
  }
  try {
    validateHeaderName(name);
    for (const value of values) {
      validateHeaderValue(name, value);
    }
  } catch {
    // The error repeats the name, and that can come from the request.
    const fix = "a name has no space, and a value has no line break and only letters of Latin-1.";
    throw new RefusedAnswer("gave an answer with a header whose name or value cannot be sent", fix);
  }
  if (onlyHttp.includes(name)) {
    throw new RefusedAnswer(`gave an answer with the header ${name}`, "take it out: the server writes it.");
  }
  if (name.startsWith("access-control-")) {
    const fix = "take it out: the server writes these for the websites that the settings of the app allow.";
    throw new RefusedAnswer("gave an answer with a header that begins with access-control-", fix);
  }
  if (name === "set-cookie" && values.some((value) => signInCookies.includes(nameOfCookie(value)))) {
    throw new RefusedAnswer(
      "gave an answer with the cookie of a sign-in",
      "give the cookie another name. Only the sign-in itself sets this one.",
    );
  }
}

/** As a browser sends it back: of `=s=1`, which has no name, it sends `s=1` (RFC 6265bis). */
const nameOfCookie = (value: string) => /^[= \t]*([^=;]*)/u.exec(value)?.[1]?.trim() ?? "";
