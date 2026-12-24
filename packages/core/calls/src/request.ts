// What the code says about a request, checked and ready to be sent (RFC 48 rules 13, 14 and 17).
import { validateHeaderName, validateHeaderValue } from "node:http";
import { type CallRequest, safeText } from "@unpublished/contracts";
import { encoded, places } from "./request-url.ts";

export interface ReadRequest {
  readonly method: string;
  readonly path: string;
  readonly values: Readonly<Record<string, string | number>>;
  /** With its `?`, or empty. */
  readonly search: string;
  /** With lowercase names. */
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Buffer | undefined;
}

const parts = ["method", "path", "values", "query", "headers", "json", "body"];
const methods = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"];
const ofTheConnection = [
  ...["host", "connection", "content-length", "transfer-encoding", "upgrade", "expect", "te", "trailer"],
  "accept-encoding",
];

/** Throws a `TypeError` that names the part and never a value. `secretHeader`: only the guard sets that one. */
export function readRequest(request: CallRequest, secretHeader?: string): ReadRequest {
  if (!isObject(request)) {
    throw new TypeError("The request has to be an object.");
  }
  // Read once, so that nothing changes between the check and the sending.
  const given = { ...request };
  const unknown = Object.keys(given).find((name) => !parts.includes(name));
  if (unknown !== undefined) {
    throw new TypeError(`"${safeText(unknown)}" is no part of a request.`);
  }
  const { method = "GET", path, values = {}, query = {}, headers = {} } = given;
  if (!methods.includes(method)) {
    throw new TypeError(`"method" has to be one of ${methods.join(", ")}.`);
  }
  const { body, type } = bodyOf(given);
  return {
    method,
    ...readPath(path, values),
    search: searchOf(query),
    headers: { ...type, ...readHeaders(headers, secretHeader?.toLowerCase()) },
    body,
  };
}

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string" && value.isWellFormed();
const isTextOrNumber = (value: unknown): value is string | number => isText(value) || Number.isFinite(value);

function readPath(path: unknown, given: unknown): Pick<ReadRequest, "path" | "values"> {
  if (!isText(path) || !path.startsWith("/") || /\p{Cc}/u.test(path) || /[{}]/u.test(path.replace(places, ""))) {
    throw new TypeError('"path" has to be a text that begins with "/", with places such as "{order}".');
  }
  if (!isObject(given)) {
    throw new TypeError('"values" has to be an object.');
  }
  const values = { ...given };
  for (const [, name = ""] of path.matchAll(places)) {
    if (!Object.hasOwn(values, name)) {
      throw new TypeError(`"path" has the place "${safeText(name)}", and "values" has nothing for it.`);
    }
  }
  return {
    path,
    values: Object.fromEntries(Object.entries(values).map(([name, value]) => [name, textOrNumber(name, value)])),
  };
}

function textOrNumber(name: string, value: unknown): string | number {
  if (!isTextOrNumber(value)) {
    throw new TypeError(`"${safeText(name)}" in "values" has to be a text or a number.`);
  }
  return value;
}

function searchOf(query: unknown): string {
  if (!isObject(query)) {
    throw new TypeError('"query" has to be an object.');
  }
  const pairs = Object.entries(query).flatMap(([name, given]) =>
    (Array.isArray(given) ? given : [given]).map((value: unknown) => {
      if (!isText(name) || !(isTextOrNumber(value) || typeof value === "boolean")) {
        throw new TypeError(
          `"${safeText(name)}" in "query" has to be a text, a number, true, false or a list of these.`,
        );
      }
      return `${encoded(name)}=${encoded(value)}`;
    }),
  );
  return pairs.length === 0 ? "" : `?${pairs.join("&")}`;
}

function readHeaders(given: unknown, secretHeader: string | undefined): Record<string, string> {
  if (!isObject(given)) {
    throw new TypeError('"headers" has to be an object.');
  }
  const headers = new Map<string, string>();
  for (const [written, value] of Object.entries(given)) {
    if (!nodeTakes(() => validateHeaderName(written))) {
      throw new TypeError('A name in "headers" is not one that a header can have.');
    }
    const name = written.toLowerCase();
    if (name === secretHeader || ofTheConnection.includes(name) || name.startsWith("proxy-")) {
      throw new TypeError(`The header "${name}" cannot be set.`);
    }
    if (headers.has(name)) {
      throw new TypeError(`The header "${name}" is there twice.`);
    }
    if (typeof value !== "string" || !nodeTakes(() => validateHeaderValue(name, value))) {
      throw new TypeError(
        `The header "${name}" has to be a text without line breaks and other signs that no header takes.`,
      );
    }
    headers.set(name, value);
  }
  return Object.fromEntries(headers);
}

/** The error of Node.js is not passed on. */
export function nodeTakes(validate: () => void): boolean {
  try {
    validate();
    return true;
  } catch {
    return false;
  }
}

function bodyOf(given: Readonly<Partial<CallRequest>>): {
  body: Buffer | undefined;
  type?: { "content-type": string };
} {
  const { body } = given;
  if (!Object.hasOwn(given, "json")) {
    if (body !== undefined && typeof body !== "string" && !(body instanceof Uint8Array)) {
      throw new TypeError('"body" has to be a text or bytes.');
    }
    // A copy: the code may go on with its bytes.
    return { body: body === undefined ? undefined : Buffer.from(body as Uint8Array) };
  }
  if (body !== undefined) {
    throw new TypeError('"json" and "body" cannot both be there.');
  }
  return { body: Buffer.from(jsonText(given.json)), type: { "content-type": "application/json" } };
}

function jsonText(value: unknown): string {
  let text: string | undefined;
  try {
    text = JSON.stringify(value);
  } catch {
    // Its message could show a name of the value.
  }
  if (text === undefined) {
    throw new TypeError('"json" has to be a value that JSON can hold.');
  }
  return text;
}
