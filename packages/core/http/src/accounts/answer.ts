// Answers the five addresses under `/.auth/` (RFC 45 rules 4, 11 to 16 and 19 to 21). None of them is an action.
import type { Failure } from "@unpublished/contracts";
import { type Exchange, headersOfAll, problemOf, transmit } from "../answer/answer.ts";
import { type SigningIn, twice } from "../checks/checks.ts";
import { BodyError, type BodyLimits, bodyOf } from "../request/request.ts";
import type { SignInCookie } from "./cookie.ts";
import { textsIn } from "./texts.ts";

export type Outcome<T> = ({ readonly ok: true } & T) | ({ readonly ok: false } & Failure);
export interface SignedIn {
  readonly user: string;
  readonly secret: string;
}
/** Without `link`: the address has a user, and somebody tried. */
export interface AccountMail {
  readonly to: string;
  readonly link?: string;
}
/** Each one rejects with the code `workspace.unavailable` if the database cannot be asked. */
export interface Accounts {
  askToSignUp(address: string): Promise<Outcome<{ readonly mail: AccountMail }>>;
  lookAt(link: string): Promise<Outcome<{ readonly for: "sign-up"; readonly address: string }>>;
  /** `older` is the secret that the browser had until now. It ends with this. */
  finish(link: string, password: string, older?: string): Promise<Outcome<SignedIn>>;
  signIn(address: string, password: string, older?: string): Promise<Outcome<SignedIn>>;
  signOut(secret: string): Promise<void>;
  whoAsks(secret: string): Promise<{ readonly user: string } | undefined>;
}
export interface AnswerOptions {
  readonly accounts: Accounts;
  /** The answer does not wait for it. */
  readonly sendMail: (mail: AccountMail) => Promise<void>;
  /** `core.signUp`. */
  readonly signUp: boolean;
  readonly cookie: SignInCookie;
  readonly body: BodyLimits;
  readonly report: (entry: {
    readonly event: "system.unexpected";
    readonly request: string;
    readonly error: unknown;
  }) => void;
}

type Done = Outcome<{ readonly data: object; readonly cookie?: string; readonly mail?: AccountMail }>;
/** Reads the body when it is needed, and not before. */
type Way = (body: () => Promise<unknown>, older: readonly string[]) => Promise<Done>;

export const addresses = ["sign-up", "link", "finish", "sign-in", "sign-out"] as const;

const closed: Done = {
  ...{ ok: false as const, code: "access.denied" },
  message: "Nobody can sign up here. Ask whoever runs the app.",
};
/** The same for each reason (rules 11 and 19). */
const failedTexts = {
  link: "This link does not count, or not any more. Ask for a new one.",
  password: "The address or the password is wrong.",
};
const withText = (done: Done, message: string): Done =>
  !done.ok && done.code === "auth.failed" ? { message, ...done } : done;

/**
 * How often the cookie may come. Signing in or out ends each one: otherwise nobody could get out of having two (rule 20).
 * The others end none, so they refuse two like every other request.
 */
const mostCookies: Readonly<Record<(typeof addresses)[number], number>> = {
  ...{ "sign-up": 1, link: 1, finish: 5, "sign-in": 5, "sign-out": 5 },
};

function waysOf({ accounts, signUp, cookie }: AnswerOptions): Readonly<Record<(typeof addresses)[number], Way>> {
  const signOutAll = async (secrets: readonly string[]) => {
    for (const secret of secrets) {
      await accounts.signOut(secret);
    }
  };
  /** The first of `older` has ended with it. The others end now, and not if it failed. */
  const signedIn = async (outcome: Outcome<SignedIn>, [, ...others]: readonly string[]): Promise<Done> => {
    if (!outcome.ok) {
      return outcome;
    }
    await signOutAll(others);
    return { ok: true, data: { user: outcome.user }, cookie: cookie.with(outcome.secret) };
  };
  return {
    "sign-up": async (body) => {
      if (!signUp) {
        return closed;
      }
      const read = textsIn(await body(), ["address"]);
      const outcome = read.ok ? await accounts.askToSignUp(read.texts.address) : read;
      return outcome.ok ? { ok: true, data: { sent: true }, mail: outcome.mail } : outcome;
    },
    link: async (body) => {
      const read = textsIn(await body(), ["link"]);
      const outcome = read.ok ? await accounts.lookAt(read.texts.link) : read;
      return outcome.ok
        ? { ok: true, data: { for: outcome.for, address: outcome.address } }
        : withText(outcome, failedTexts.link);
    },
    finish: async (body, older) => {
      const read = textsIn(await body(), ["link", "password"]);
      const outcome = read.ok ? await accounts.finish(read.texts.link, read.texts.password, older[0]) : read;
      return withText(await signedIn(outcome, older), failedTexts.link);
    },
    "sign-in": async (body, older) => {
      const read = textsIn(await body(), ["address", "password"]);
      const outcome = read.ok ? await accounts.signIn(read.texts.address, read.texts.password, older[0]) : read;
      return withText(await signedIn(outcome, older), failedTexts.password);
    },
    "sign-out": async (body, older) => {
      const read = textsIn(await body(), []);
      if (!read.ok) {
        return read;
      }
      await signOutAll(older);
      return { ok: true, data: { signedOut: true }, cookie: cookie.gone };
    },
  };
}

export function makeAnswer(options: AnswerOptions) {
  const { cookie, body: limits, report } = options;
  const ways = waysOf(options);

  return async ({ address, request, headers }: SigningIn, exchange: Exchange, number: string): Promise<void> => {
    const { incoming, response } = exchange;
    const unexpected = (error: unknown) => report({ event: "system.unexpected", request: number, error });
    const way = addresses.find((name) => name === address);
    const { bytes, json } = bodyOf(incoming, limits, () => {
      if (request.received.get("expect")?.toLowerCase() === "100-continue") {
        response.writeContinue();
      }
    });
    /** Signing out needs no body, and so no type of one. */
    const read = async () => (way === "sign-out" && (await bytes()).length === 0 ? {} : json());

    const answered = async (): Promise<Done> => {
      if (way === undefined) {
        return { ok: false, code: "request.unknown_address" };
      }
      if (request.method !== "POST") {
        return { ok: false, code: "request.wrong_method" };
      }
      const secrets = cookie.secretsIn(request);
      return secrets.length > mostCookies[way]
        ? { ok: false, code: "auth.required", message: twice }
        : ways[way](read, [...new Set(secrets)]);
    };
    const done = await answered().catch((error: unknown): Done => {
      const known = failureOf(error);
      if (known === undefined) {
        unexpected(error);
      }
      return { ok: false, ...(known ?? { code: "system.unexpected" }) };
    });
    if (done.ok && done.mail !== undefined) {
      const { mail } = done;
      // After the answer was given out, also for one that computes or throws at once: it is the same for every address.
      setImmediate(async () => {
        try {
          await options.sendMail(mail);
        } catch (error) {
          unexpected(error);
        }
      });
    }
    await transmit(exchange, done.ok ? success(done, headers) : refusal(done, headers, number));
  };
}

type Headers = Readonly<Record<string, string>>;

const success = ({ data, cookie }: { readonly data: object; readonly cookie?: string }, headers: Headers) => ({
  status: 200,
  headers: {
    ...{ ...headersOfAll, ...headers, "content-type": "application/json" },
    ...(cookie === undefined ? {} : { "set-cookie": cookie }),
  },
  body: JSON.stringify({ data }),
});

/** It never sets a cookie. After a sign-out that failed, the browser still has its own, and can try again. */
function refusal({ ok: _, ...failure }: { readonly ok: false } & Failure, headers: Headers, number: string) {
  const answer = problemOf(failure, { request: number });
  const allow = failure.code === "request.wrong_method" ? { allow: "POST" } : {};
  return { ...answer, headers: { ...answer.headers, ...headers, ...allow } };
}

function failureOf(error: unknown): Failure | undefined {
  if (error instanceof BodyError) {
    return { code: error.code, message: error.message };
  }
  return isAway(error) ? { code: "system.busy" } : undefined;
}

/** The database cannot be asked (rule 30). */
export const isAway = (error: unknown): boolean =>
  error instanceof Error && "code" in error && error.code === "workspace.unavailable";
