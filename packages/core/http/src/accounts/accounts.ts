// The door of this folder: signing up, in and out, and who has the cookie of a sign-in (RFC 45). In development alone.
import type { WhoAsks } from "../checks/checks.ts";
import { type AnswerOptions, addresses, isAway, makeAnswer, signedInAddress } from "./answer.ts";
import { knownCookie, signInCookie } from "./cookie.ts";
import { type MeOptions, makeWhoIsSignedIn } from "./me.ts";

export type { AccountMail, Accounts, From, Outcome, SignedIn } from "./answer.ts";
export type { SeenMember } from "./me.ts";

interface Where {
  readonly mode: "development" | "production";
  readonly port: number;
}

export function makeSigningIn(
  options: Omit<AnswerOptions, "cookie" | "known" | "me"> & Omit<MeOptions, "cookie"> & Where,
) {
  const cookie = signInCookie(options.mode, options.port);
  return {
    cookie: cookie.name,
    addresses: { all: addresses, me: signedInAddress },
    answer: makeAnswer({
      ...options,
      cookie,
      known: knownCookie(options.mode, options.port),
      me: makeWhoIsSignedIn({ ...options, cookie }),
    }),
    /** `others` is asked for everything that is not the cookie of a sign-in (rule 27). */
    whoAsks<Asker>(others: WhoAsks<Asker>): WhoAsks<Asker> {
      return async (credentials) => {
        const secret = credentials.cookies[cookie.name];
        if (secret === undefined) {
          return others(credentials);
        }
        try {
          const found = await options.accounts.whoAsks(secret, credentials.workspaceNames);
          return found === undefined
            ? { kind: "nobody", code: "auth.required" }
            : { kind: "user", user: found.user, proven: found.proven };
        } catch (error) {
          if (isAway(error)) {
            return { kind: "nobody", code: "system.busy" };
          }
          throw error;
        }
      };
    },
  };
}
