// The address of a server, and the path of a request behind it (RFC 48 rules 5, 15 and 16).
import type { CallRequest } from "@unpublished/contracts";

/** `URL` alone would leave out line breaks and spaces, read `\\` as `/`, and take `https:host`. */
const addressForm = /^https?:\/\/[^/?#@\\\s]+(?:\/[^?#\\\s]*)?$/iu;

/** Undefined for a text of another form than rule 5 has. */
export function readAddress(text: string): URL | undefined {
  return addressForm.test(text) ? (URL.parse(text) ?? undefined) : undefined;
}

/** Everything but letters, digits, `-`, `_`, `.` and `~` as a code. */
export const encoded = (value: string | number | boolean): string =>
  encodeURIComponent(value).replace(/[!'()*]/gu, (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`);

export const places = /\{([^{}/]*)\}/gu;
/** Empty, `.` or `..`. `URL` and servers read `%2e` as `.` too. */
const leadsAway = /^(?:\.|%2e){0,2}$/iu;

/** The whole path that is sent. Undefined if it could lead to another place than the code meant. */
export function pathBehind({ pathname }: URL, { path, values = {} }: Pick<CallRequest, "path" | "values">) {
  if (/[\\?#]/u.test(path) || Object.values(values).some((value) => ["", ".", ".."].includes(String(value)))) {
    return undefined;
  }
  const filled = path.replace(places, (_, name: string) => encoded(values[name] ?? ""));
  // One `/` at the end is part of many addresses, and leads nowhere else.
  const [, ...parts] = filled.replace(/(?<=.)\/$/u, "").split("/");
  if (filled !== "/" && parts.some((part) => leadsAway.test(part))) {
    return undefined;
  }
  const url = new URL("http://localhost");
  url.pathname = pathname.replace(/\/$/u, "") + filled;
  return url.pathname;
}
