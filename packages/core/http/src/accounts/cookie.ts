// The cookie that keeps somebody signed in (RFC 45 rules 25 and 26, RFC 47 rule 10).
import type { ReadRequest } from "../request/request.ts";

const thirtyDays = 2_592_000;

export interface SignInCookie {
  readonly name: string;
  /** The value of `Set-Cookie`. It holds the secret, so it is for the answer alone. */
  with(secret: string): string;
  /** Takes it away from the browser. */
  readonly gone: string;
  /** One for each time that the cookie came. */
  secretsIn(request: Pick<ReadRequest, "cookies">): readonly string[];
}

/**
 * In development, a browser gives a cookie to all ports of a computer, so two apps would take it from each other. In
 * production, it takes one with `__Host-` only over `https` and from this very host, so no neighbouring host can set it.
 */
export function signInCookie(mode: "development" | "production", port: number): SignInCookie {
  const isInProduction = mode === "production";
  const name = isInProduction ? "__Host-sign-in" : `sign-in-${port}`;
  const written = (value: string, seconds: number) =>
    `${name}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; SameSite=Lax${isInProduction ? "; Secure" : ""}`;
  return {
    name,
    with: (secret) => written(secret, thirtyDays),
    gone: written("", 0),
    secretsIn: ({ cookies }) => cookies.filter((cookie) => cookie[0] === name).map(([, secret]) => secret),
  };
}
