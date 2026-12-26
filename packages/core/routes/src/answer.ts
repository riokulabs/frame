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

/**
 * Throws an `UnsendableAnswer` for a value that cannot be sent. `before` stands in front of the path of a redirect, so that it
 * stays in the company of the request.
 */
export function routeAnswerFrom(value: unknown, before = ""): RouteAnswer {
  const answer = partsOf(value, before);
  const headers = new Headers(answer.headers);
  // Several of one name stay apart only for cookies, and nothing else needs that.
  const cookies = headers.getSetCookie();
  headers.delete("set-cookie");
  return safeAsPage({
    ...answer,
    headers: { ...Object.fromEntries(headers), ...(cookies.length > 0 && { "set-cookie": cookies }) },
  });
}

interface SentAnswer {
  readonly headers: Readonly<Record<string, string | readonly string[]>>;
  readonly body?: unknown;
}
/** A policy of its own replaces ours. The names of the headers are in small letters. */
export function safeAsPage<Answer extends SentAnswer>(answer: Answer): Answer {
  const { body, headers } = answer;
  const canBePage = body !== undefined && !runsNoScript.test(String(headers["content-type"] ?? ""));
  return canBePage && headers["content-security-policy"] === undefined
    ? { ...answer, headers: { ...headers, "content-security-policy": withoutScripts } }
    : answer;
}

/**
 * One single type that no browser shows as a page. In a page of this address, a script would have the rights of whoever
 * looks at it, and more types are shown as one than anybody lists. So every other type counts as a page, and so do two
 * types in one header, of which a browser takes the last.
 */
const runsNoScript =
  /^(?:application\/(?:json|octet-stream|pdf)|text\/(?:plain|css|csv|event-stream|javascript)|image\/(?:png|jpeg|gif|webp|avif)|(?:audio|video|font)\/[\w.-]+)\s*(?:;[^,]*)?$/iu;
const withoutScripts = "script-src 'none'; object-src 'none'; base-uri 'none'";

interface AnswerParts extends Omit<RouteAnswer, "headers"> {
  readonly headers: Headers;
}

function partsOf(value: unknown, before = ""): AnswerParts {
  if (value instanceof Response) {
    return partsOfResponse(value);
  }
  if (value instanceof Redirect) {
    const { status = 303 } = value.options;
    return { status, headers: new Headers({ location: targetOf(value, before) }) };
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

/**
 * What may stay of an answer that `fetch` gave: only what describes its body. All others speak of the other connection, or
 * for the address of the other server, which would then decide about the cookies, the caches and the scripts of this app.
 */
const describesBody = ["content-type", "content-disposition", "content-language", "content-range"];

function partsOfResponse(response: Response): AnswerParts {
  if (response.bodyUsed) {
    throw new UnsendableAnswer(
      "returned a Response whose body was read already",
      "return a copy of it, made with clone().",
    );
  }
  const headers = new Headers(response.headers);
  if (response.url !== "") {
    for (const name of [...headers.keys()].filter((name) => !describesBody.includes(name))) {
      headers.delete(name);
    }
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
  if ((status === 204 || status === 205 || status === 304) && value !== undefined) {
    throw new UnsendableAnswer(
      `gave a value and the status ${status} to reply`,
      "take another status, or give undefined.",
    );
  }
  for (const [name, given] of Object.entries(headers)) {
    try {
      inner.headers.delete(name);
      for (const one of typeof given === "string" ? [given] : given) {
        inner.headers.append(name, one);
      }
    } catch {
      // The error repeats the name or the value, and that can come from the request.
      const fix = "a name has no space, and a value has no line break and only letters of Latin-1.";
      throw new UnsendableAnswer("gave reply a header with a name or a value that cannot be sent", fix);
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
function targetOf({ to, options }: Redirect, before: string): string {
  if (options.outside) {
    const url = !hidden.test(to) ? URL.parse(to) : null;
    if (url === null || !["http:", "https:"].includes(url.protocol)) {
      throw new UnsendableAnswer(
        "gave redirect no whole address of another website",
        "begin it with https:// or http://.",
      );
    }
    return url.href;
  }
  const path = pathOf(to);
  if (path === undefined) {
    throw new UnsendableAnswer(
      "gave redirect an address that is no path of the app",
      'begin it with one "/", as in "/projects". For another website, write { outside: true }.',
    );
  }
  return namesCompany(path) ? path : `${before}${path === "/" && before !== "" ? "" : path}`;
}

/** Nothing if a browser could read it as another website. */
function pathOf(to: string): string | undefined {
  const url = !hidden.test(to) && to.startsWith("/") ? URL.parse(to, here) : null;
  return url === null || url.origin !== here || url.pathname.startsWith("//")
    ? undefined
    : `${url.pathname}${url.search}${url.hash}`;
}
const namesCompany = (path: string) => path.startsWith("/w/");

/** How the links of a request are made. The server knows its settings and its company. */
export interface RouteLinks {
  /** What the request had in front of the path of the app, such as `/w/acme`. Often nothing. */
  readonly before: string;
  /** `path` begins with one `/`. */
  linkTo(path: string): string;
}

/** What the code of a route gets. It throws for what is no path of the app. */
export const linkToWith =
  ({ linkTo }: RouteLinks) =>
  (to: string): string => {
    const path = typeof to === "string" ? pathOf(to) : undefined;
    if (path === undefined) {
      throw new UnsendableAnswer(
        "gave linkTo an address that is no path of the app",
        'begin it with one "/", as in "/projects".',
      );
    }
    return linkTo(path);
  };
