// The cookie that keeps somebody signed in, and that of a known browser (RFC 45 rules 25 and 26, RFC 47 rule 10, RFC 52 rule 10).
import type { ReadRequest } from "../request/request.ts";

/** In seconds. */
const [thirtyDays, ninetyDays] = [2_592_000, 7_776_000];

export interface SignInCookie {
  readonly name: string;
  /** The value of `Set-Cookie`. It holds the secret, so it is for the answer alone. */
  with(secret: string): string;
  /** Takes it away from the browser. */
  readonly gone: string;
  /** One for each time that the cookie came. */
  secretsIn(request: Pick<ReadRequest, "cookies">): readonly string[];
}

/** It opens nothing: with it, a browser only has a count of its own for wrong passwords. */
export interface KnownCookie {
  /** The value of `Set-Cookie`. */
  with(known: string): string;
  /** `undefined` also if it came twice: nobody can say which one counts. */
  valueIn(request: Pick<ReadRequest, "cookies">): string | undefined;
}

/**
 * In development, a browser gives a cookie to all ports of a computer, so two apps would take it from each other. In
 * production, it takes one with `__Host-` only over `https` and from this very host, so no neighbouring host can set it.
 */
function cookieOf(mode: "development" | "production", port: number, called: string) {
  const isInProduction = mode === "production";
  const name = isInProduction ? `__Host-${called}` : `${called}-${port}`;
  const written = (value: string, seconds: number) =>
    `${name}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; SameSite=Lax${isInProduction ? "; Secure" : ""}`;
  const valuesIn = ({ cookies }: Pick<ReadRequest, "cookies">) =>
    cookies.filter((cookie) => cookie[0] === name).map(([, value]) => value);
  return { name, written, valuesIn };
}

export function signInCookie(mode: "development" | "production", port: number): SignInCookie {
  const { name, written, valuesIn } = cookieOf(mode, port, "sign-in");
  return { name, with: (secret) => written(secret, thirtyDays), gone: written("", 0), secretsIn: valuesIn };
}

export function knownCookie(mode: "development" | "production", port: number): KnownCookie {
  const { written, valuesIn } = cookieOf(mode, port, "known");
  return {
    with: (known) => written(known, ninetyDays),
    valueIn(request) {
      const [value, ...others] = valuesIn(request);
      return others.length === 0 ? value : undefined;
    },
  };
}
