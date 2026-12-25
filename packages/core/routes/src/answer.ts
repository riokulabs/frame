// What a route answers: the value of its code as it is sent, or a refusal that the caller may hear.
import { type Failure, Html, Redirect, Reply } from "@unpublished/contracts";

export interface RouteAnswer {
  readonly status: number;
  readonly headers: Readonly<Record<string, string | string[]>>;
  readonly body?: string | ReadableStream<Uint8Array>;
}

/** The caller hears of it, with its code. */
export class RouteRefusal extends Error {
  readonly code: string;
  readonly failure: Failure;
  /** The author of the route has to change something, so it belongs in the log too. */
  readonly isFaultOfRoute: boolean;

  constructor(failure: Failure, isFaultOfRoute = false) {
    super(failure.message);
    this.code = failure.code;
    this.failure = failure;
    this.isFaultOfRoute = isFaultOfRoute;
  }
}

/**
 * What the code of a route returned cannot be sent. Both texts stand in the log, where the text of other errors never
 * does, so they hold nothing of the value.
 */
export class UnsendableAnswer extends TypeError {
  /** Behind the name of the route, such as "returned a function". */
  readonly what: string;
  readonly fix: string;

  constructor(what: string, fix: string) {
    super(`This route ${what}. The fix: ${fix}`);
    this.what = what;
    this.fix = fix;
  }
}

/** Throws an `UnsendableAnswer` for a value that cannot be sent. */
export function routeAnswerFrom(value: unknown): RouteAnswer {
  const answer = partsOf(value);
  const headers = new Headers(answer.headers);
  // A header of its own replaces ours. Several of one name stay apart only for cookies, and nothing else needs that.
  const type = headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (showsAsDocument.test(type) && !headers.has("content-security-policy")) {
    headers.set("content-security-policy", withoutScripts);
  }
  const cookies = headers.getSetCookie();
  headers.delete("set-cookie");
  return {
    ...answer,
    headers: { ...Object.fromEntries(headers), ...(cookies.length > 0 && { "set-cookie": cookies }) },
  };
}

/** What a browser shows as a page of this address, where a script would have the rights of whoever looks at it. */
const showsAsDocument = /^(?:text\/html|text\/xml|application\/xml|.+\+xml)$/u;
const withoutScripts = "script-src 'none'; object-src 'none'; base-uri 'none'";

interface AnswerParts extends Omit<RouteAnswer, "headers"> {
  readonly headers: Headers;
}

function partsOf(value: unknown): AnswerParts {
  if (value instanceof Response) {
    return partsOfResponse(value);
  }
  if (value instanceof Redirect) {
    const { status = 303 } = value.options;
    return { status, headers: new Headers({ location: targetOf(value) }) };
  }
  if (value instanceof Reply) {
    return partsOfReply(value);
  }
  if (value === undefined) {
    return { status: 204, headers: new Headers() };
  }
  const { type, body } = bodyFrom(value);
  return { status: 200, headers: new Headers({ "content-type": type }), body };
}

function partsOfResponse(response: Response): AnswerParts {
  if (response.bodyUsed) {
    throw new UnsendableAnswer(
      "returned a Response whose body was read already",
      "return a copy of it, made with clone().",
    );
  }
  const headers = new Headers(response.headers);
  // One that `fetch` gave has them of the other connection, and its body was unpacked on the way.
  const foreign = response.url === "" ? [] : ["content-length", "transfer-encoding", "connection", "content-encoding"];
  for (const name of foreign) {
    headers.delete(name);
  }
  if (response.body !== null && !headers.has("content-type")) {
    headers.set("content-type", "application/octet-stream");
  }
  return { status: response.status, headers, ...(response.body && { body: response.body }) };
}

function partsOfReply({ value, options }: Reply): AnswerParts {
  if (value instanceof Response || value instanceof Reply || value instanceof Redirect) {
    throw new UnsendableAnswer("gave a complete answer to reply", "return that answer itself, without reply.");
  }
  const inner = partsOf(value);
  const { status = value === undefined ? 204 : 200, headers = {} } = options;
  if ((status === 204 || status === 304) && value !== undefined) {
    throw new UnsendableAnswer(
      `gave a value and the status ${status} to reply`,
      "take another status, or give undefined.",
    );
  }
  for (const [name, given] of Object.entries(headers)) {
    inner.headers.delete(name);
    for (const one of typeof given === "string" ? [given] : given) {
      inner.headers.append(name, one);
    }
  }
  return { ...inner, status };
}

function bodyFrom(value: unknown): { readonly type: string; readonly body: string } {
  if (typeof value === "string") {
    return { type: "text/plain; charset=utf-8", body: value };
  }
  if (value instanceof Html) {
    return { type: "text/html; charset=utf-8", body: value.markup };
  }
  let body: string | undefined;
  try {
    body = JSON.stringify(value); // It throws for a BigInt, and for a value that holds itself.
  } catch {
    // The same as for a value that has no JSON at all.
  }
  if (body === undefined) {
    const fix = "return texts, numbers, lists and plain objects. Write a BigInt as a text.";
    throw new UnsendableAnswer("returned a value that cannot be written as JSON", fix);
  }
  return { type: "application/json", body };
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: a browser leaves some of them out, and then reads another address.
const hidden = /[\u0000-\u0020\u007f\\]/u;
const here = "http://app.invalid";

/** A path that a browser reads as another website, such as "//evil.example", is refused in every way to write it. */
function targetOf({ to, options }: Redirect): string {
  const isClear = !hidden.test(to);
  if (options.outside) {
    const url = isClear ? URL.parse(to) : null;
    if (url === null || !["http:", "https:"].includes(url.protocol)) {
      throw new UnsendableAnswer(
        "gave redirect no whole address of another website",
        "begin it with https:// or http://.",
      );
    }
    return url.href;
  }
  const url = isClear && to.startsWith("/") ? URL.parse(to, here) : null;
  if (url === null || url.origin !== here || url.pathname.startsWith("//")) {
    throw new UnsendableAnswer(
      "gave redirect an address that is no path of the app",
      'begin it with one "/", as in "/projects". For another website, write { outside: true }.',
    );
  }
  return `${url.pathname}${url.search}${url.hash}`;
}
