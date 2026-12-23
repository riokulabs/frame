// The cookie that keeps somebody signed in (RFC 45 rules 25 and 26).
import type { ReadRequest } from "../request/request.ts";

const thirtyDays = 2_592_000;

export interface SignInCookie {
  readonly name: string;
  /** The value of `Set-Cookie`. It holds the secret, so it is for the answer alone. */
  with(secret: string): string;
  /** Takes it away from the browser. */
  readonly gone: string;
  secretIn(request: Pick<ReadRequest, "cookies">): string | undefined;
}

/** A browser gives a cookie to all ports of a computer, so two apps would take it from each other. */
export function signInCookie(port: number): SignInCookie {
  const name = `sign-in-${port}`;
  const written = (value: string, seconds: number) =>
    `${name}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; SameSite=Lax`;
  return {
    name,
    with: (secret) => written(secret, thirtyDays),
    gone: written("", 0),
    secretIn: ({ cookies }) => cookies.find((cookie) => cookie[0] === name)?.[1],
  };
}
