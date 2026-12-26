// The link that opens an app in development, and the cookie that it gives (RFC 31 rules 13, 14, 17 and 18).
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { ReadRequest } from "../request/request.ts";

/** The names of this computer, as they stand in an address (RFC 31 rule 11). */
export const ownNames = ["localhost", "127.0.0.1", "[::1]"] as const;

/** As a browser writes it: without port 80. */
export const withPort = (name: string, port: number): string => (port === 80 ? name : `${name}:${port}`);

/** Printed or logged, it shows neither the link nor the cookie. */
export interface Link {
  /** What the window of the developer shows. For nothing else: whoever has this text gets in. */
  window(): string;
  isOpenedBy(request: ReadRequest): boolean;
  hasCookie(request: ReadRequest): boolean;
  /** The answer to whoever opens the link. */
  answer(): { readonly status: 303; readonly headers: Readonly<Record<string, string>> };
}

/** Whoever has one of them gets in. */
export interface LinkSecrets {
  readonly link: string;
  readonly cookie: string;
}

/** As `newSecret` makes it. Anything else could be guessed. */
const secretForm = /^[A-Za-z0-9_-]{43}$/;
const isWhole = ({ link, cookie }: LinkSecrets) =>
  [link, cookie].every((one) => typeof one === "string" && secretForm.test(one)) && link !== cookie;

/** Without `secrets`, or if one of them is not whole, both are new for this start, and hold until the process ends. */
export function makeLink(port: number, allowOrigins: readonly string[], secrets?: LinkSecrets): Link {
  const { link: secret, cookie } = secrets && isWhole(secrets) ? secrets : { link: newSecret(), cookie: newSecret() };
  const [secretHash, cookieHash] = [hashOf(secret), hashOf(cookie)];
  // A browser gives a cookie to all ports of a computer, so two apps would take it from each other.
  const cookieName = `try-${port}`;
  const address = (name: string) => `http://${withPort(name, port)}/.try/${secret}`;
  return {
    window: () =>
      [
        "This app runs in development. It answers only this computer, and only through this link:",
        `  ${address("localhost")}`,
        ...allowOrigins.map((entry) => new URL(entry)).flatMap((page) => noteOn(page, address)),
      ].join("\n"),
    isOpenedBy: ({ method, path }) =>
      method === "GET" && path.length === 2 && path[0] === ".try" && isSame(path[1] ?? "", secretHash),
    hasCookie: ({ cookies }) => cookies.some(([name, value]) => name === cookieName && isSame(value, cookieHash)),
    answer: () => ({
      status: 303,
      headers: { location: "/", "set-cookie": `${cookieName}=${cookie}; Path=/; HttpOnly; SameSite=Strict` },
    }),
  };
}

/** A browser takes two names for two websites, and gives the cookie of one to no page of the other. */
function noteOn({ hostname, origin }: URL, address: (name: string) => string): readonly string[] {
  if (hostname === "localhost") {
    return [];
  }
  return ownNames.some((name) => name === hostname)
    ? [`For the page at ${origin}, open the link with the same name:`, `  ${address(hostname)}`]
    : [`For the page at ${origin}, no link works: a browser takes it for another website.`];
}

const newSecret = () => randomBytes(32).toString("base64url");
const hashOf = (text: string) => createHash("sha256").update(text).digest();
const isSame = (text: string, hash: Buffer) => timingSafeEqual(hashOf(text), hash);
