// Who may ask an app in development (RFC 31 rules 15 to 17, RFC 36 rule 12, step 3).
import type { ReadRequest } from "../request/request.ts";
import { type Link, ownNames, withPort } from "./link.ts";

export type Visitor =
  /** Has the cookie, and goes on. */
  | "known"
  /** Opens the link, and gets `Link.answer`. */
  | "opens"
  /** Lacks only the cookie. Without a sign-in or a token that the app knows, it is a stranger. */
  | "without_cookie"
  /** Asks from a page of another address. It is a stranger too, but its browser may ask first (RFC 36 rule 21). */
  | "foreign_page"
  /** Asks under another name. It ends here, whatever it brings. */
  | "stranger";

export interface TryOut {
  /** Where the app listens. */
  readonly port: number;
  /** Pages of another address that may use the app (RFC 31 rule 20). */
  readonly allowOrigins: readonly string[];
  readonly link: Pick<Link, "isOpenedBy" | "hasCookie">;
}

export function makeIsStranger({ port, allowOrigins, link }: TryOut): (request: ReadRequest) => Visitor {
  const hosts = ownNames.flatMap((name) => [`${name}:${port}`, withPort(name, port)]);
  const origins = [...hosts.map((host) => `http://${host}`), ...allowOrigins.map((entry) => new URL(entry).origin)];
  return (request) => {
    const [host, origin] = [request.received.get("host"), request.received.get("origin")];
    // Compared as whole texts, so no other way to write an address of this computer counts.
    if (!hosts.includes(host?.toLowerCase() ?? "")) {
      return "stranger";
    }
    if (origin !== undefined && !origins.includes(origin)) {
      return "foreign_page";
    }
    if (link.isOpenedBy(request)) {
      return "opens";
    }
    return link.hasCookie(request) ? "known" : "without_cookie";
  };
}
