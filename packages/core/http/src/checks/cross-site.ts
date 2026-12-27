// Keeps a page of another website from changing something in the name of a member (RFC 36 rules 18 to 21).
import type { ReadRequest } from "../request/request.ts";

export interface OwnSites {
  /** The names of the cookies that hold a sign-in. */
  readonly signInCookies: readonly string[];
  /** Pages of another address that may use the app (RFC 31 rule 20). */
  readonly allowOrigins: readonly string[];
  readonly publicUrl?: string;
  /** Such as `*.example.com`. */
  readonly workspaceHost?: string;
  /** In development alone: what RFC 31 rule 17 takes, such as `http://localhost:3000`. */
  readonly inDevelopment?: readonly string[];
}
export interface SiteRefusal {
  readonly code: "auth.cross_site" | "auth.required";
  readonly message: string;
}
type Headers = Readonly<Record<string, string>>;
export interface Sites {
  /** Nothing if the request passes. */
  check(request: ReadRequest): SiteRefusal | undefined;
  /**
   * For whoever needs no sign-in to change something: at the addresses that sign somebody in, and at an open route that
   * saves. A page of another website must not do that either. A program sends none of these headers, and passes.
   */
  checkAnybody(request: ReadRequest): SiteRefusal | undefined;
  /** The answer to the first question of a browser. Nothing if the request is none. */
  preflight(request: ReadRequest): { readonly status: 204; readonly headers: Headers } | undefined;
  /** What every other answer needs, so that a page of `allowOrigins` may read it. */
  headersFor(request: ReadRequest): Headers;
}

/** For a request that brings the cookie of a sign-in and a token. */
export const twoWays = {
  code: "auth.required",
  message: "Send the cookie of a sign-in or a token, and not both.",
} as const;
const foreign = { code: "auth.cross_site", message: "This request does not come from a page of the app." } as const;

export function sitesOf(sites: OwnSites): Sites {
  const { signInCookies, publicUrl, workspaceHost, inDevelopment = [] } = sites;
  // The settings are read as addresses. What a request says is compared as a whole text, and never read.
  const allowed = new Set(sites.allowOrigins.map((entry) => new URL(entry).origin));
  const common = publicUrl === undefined ? undefined : new URL(publicUrl).origin;

  /** On the host of a workspace that very host, and nowhere the one of another customer. */
  const ownOrigin = (host: string) =>
    workspaceHost !== undefined && fits(host, workspaceHost) ? `https://${host.replace(/:443$/u, "")}` : common;
  /** A sign that the request comes from a page that may send it (rule 19). */
  const hasSign = ({ received }: ReadRequest) => {
    const [origin, site] = [received.get("origin"), received.get("sec-fetch-site")];
    if (origin !== undefined && allowed.has(origin)) {
      return true;
    }
    if (site !== undefined) {
      return site === "same-origin" || site === "none";
    }
    const own = ownOrigin((received.get("host") ?? "").toLowerCase());
    return origin !== undefined && (origin === own || inDevelopment.includes(origin));
  };
  const headersFor = ({ received }: ReadRequest): Headers => {
    const origin = received.get("origin");
    return origin === undefined || !allowed.has(origin)
      ? {}
      : { "access-control-allow-origin": origin, "access-control-allow-credentials": "true", vary: "Origin" };
  };
  const bringsCookie = ({ cookies }: ReadRequest) => cookies.some(([name]) => signInCookies.includes(name));
  return {
    headersFor,
    checkAnybody(request) {
      const isOfBrowser = request.received.has("origin") || request.received.has("sec-fetch-site");
      return (isOfBrowser || bringsCookie(request)) && !hasSign(request) ? foreign : undefined;
    },
    check(request) {
      if (!bringsCookie(request)) {
        return undefined;
      }
      if (request.bearer !== undefined) {
        return twoWays;
      }
      return request.method === "GET" || request.method === "HEAD" || hasSign(request) ? undefined : foreign;
    },
    preflight(request) {
      const method = request.received.get("access-control-request-method");
      if (request.method !== "OPTIONS" || method === undefined) {
        return undefined;
      }
      const headers = headersFor(request);
      if (Object.keys(headers).length === 0) {
        return { status: 204, headers };
      }
      const names = request.received.get("access-control-request-headers");
      return {
        status: 204,
        headers: {
          ...headers,
          "access-control-allow-methods": method,
          ...(names === undefined ? {} : { "access-control-allow-headers": names }),
          "access-control-max-age": "600",
        },
      };
    },
  };
}

/** One part in place of the `*`, and the rest as it is. The port does not count. */
function fits(host: string, pattern: string): boolean {
  const [first = "", ...rest] = (host.split(":")[0] ?? "").split(".");
  return /^[a-z0-9-]+$/u.test(first) && `*.${rest.join(".")}` === pattern.toLowerCase();
}
