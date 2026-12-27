// Answers the addresses under `/.auth/` (RFC 45 rules 4, 11 to 16, 19 to 21 and 51, RFC 51 rules 16 and 17, RFC 52 rules 8 to 14).
// None of them is an action.
import type { Failure } from "@unpublished/contracts";
import { type Exchange, headersOfAll, problemOf, type WhyRefused, withReason } from "../answer/answer.ts";
import { type SigningIn, twice } from "../checks/checks.ts";
import { BodyError, type BodyLimits, bodyOf } from "../request/request.ts";
import type { KnownCookie, SignInCookie } from "./cookie.ts";
import type { makeWhoIsSignedIn } from "./me.ts";
import { textsIn } from "./texts.ts";

export type Outcome<T> = ({ readonly ok: true } & T) | ({ readonly ok: false } & Failure);
export interface SignedIn {
  readonly user: string;
  readonly secret: string;
  /** For the cookie of a known browser. */
  readonly known: string;
}
/** From where somebody asks (RFC 52 rules 4 and 10). */
export interface From {
  readonly sender: string;
  /** The value of the cookie of a known browser, if there is exactly one. */
  readonly known?: string;
}
/** What a person is told by mail (RFC 51 rule 8). */
export type AccountMail =
  | { readonly mail: "sign-up" | "new-password"; readonly to: string; readonly link: string }
  | { readonly mail: "sign-up-taken" | "password-changed"; readonly to: string };
/** Each one rejects with the code `workspace.unavailable` if the database cannot be asked. */
export interface Accounts {
  /** Without `mail`, the address got enough of them. */
  askToSignUp(address: string, from: From): Promise<Outcome<{ readonly mail?: AccountMail }>>;
  /** Without `mail`, nobody has this address, or it got enough of them. */
  askForNewPassword(address: string, from: From): Promise<Outcome<{ readonly mail?: AccountMail }>>;
  lookAt(link: string): Promise<Outcome<{ readonly for: "sign-up" | "new-password"; readonly address: string }>>;
  /** `older` is the secret that the browser had until now. It ends with this. */
  finish(
    link: string,
    password: string,
    from: From,
    older?: string,
  ): Promise<Outcome<SignedIn & { readonly mail?: AccountMail }>>;
  signIn(address: string, password: string, from: From, older?: string): Promise<Outcome<SignedIn>>;
  signOut(secret: string): Promise<void>;
  /** `workspaceNames`: how the request names its workspace, which nobody has looked for yet. */
  whoAsks(
    secret: string,
    workspaceNames: readonly (string | undefined)[],
  ): Promise<{ readonly user: string; readonly proven: boolean } | undefined>;
}
export interface AnswerOptions {
  readonly accounts: Accounts;
  /** The answer does not wait for it. */
  readonly sendMail: (mail: AccountMail) => Promise<void>;
  /** `core.signUp`. */
  readonly signUp: boolean;
  readonly cookie: SignInCookie;
  readonly known: KnownCookie;
  readonly me: ReturnType<typeof makeWhoIsSignedIn>;
  /** The address of the sender (RFC 47 rule 6). */
  readonly senderOf: (exchange: Exchange) => string;
  readonly body: BodyLimits;
  readonly whyRefused?: WhyRefused | undefined;
  readonly report: (entry: {
    readonly event: "system.unexpected";
    readonly request: string;
    readonly error: unknown;
  }) => void;
}

type Done = Outcome<{ readonly data: object; readonly cookies?: string[]; readonly mail?: AccountMail }>;
/** Reads the body when it is needed, and not before. */
type Way = (body: () => Promise<unknown>, older: readonly string[], from: From) => Promise<Done>;

export const addresses = ["sign-up", "new-password", "link", "finish", "sign-in", "sign-out"] as const;
/** The only one with `GET`. It changes nothing. */
export const signedInAddress = "me";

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
  ...{ "sign-up": 1, "new-password": 1, link: 1, finish: 5, "sign-in": 5, "sign-out": 5 },
};

function waysOf({ accounts, signUp, cookie, known }: AnswerOptions): Readonly<Record<(typeof addresses)[number], Way>> {
  const signOutAll = async (secrets: readonly string[]) => {
    for (const secret of secrets) {
      await accounts.signOut(secret);
    }
  };
  /** It says the same for every address. */
  const sent = async (
    body: unknown,
    from: From,
    ask: (address: string, from: From) => Promise<Outcome<{ readonly mail?: AccountMail }>>,
  ): Promise<Done> => {
    const read = textsIn(body, ["address"]);
    const outcome = read.ok ? await ask(read.texts.address, from) : read;
    return outcome.ok ? { ok: true, data: { sent: true }, ...(outcome.mail && { mail: outcome.mail }) } : outcome;
  };
  /** The first of `older` has ended with it. The others end now, and not if it failed. */
  const signedIn = async (
    outcome: Outcome<SignedIn & { readonly mail?: AccountMail }>,
    [, ...others]: readonly string[],
  ): Promise<Done> => {
    if (!outcome.ok) {
      return outcome;
    }
    await signOutAll(others);
    const { user, secret, mail } = outcome;
    const cookies = [cookie.with(secret), known.with(outcome.known)];
    return { ok: true, data: { user }, cookies, ...(mail && { mail }) };
  };
  return {
    "sign-up": async (body, _, from) => (signUp ? sent(await body(), from, accounts.askToSignUp) : closed),
    // Also where nobody may sign up: whoever has a user may get in again.
    "new-password": async (body, _, from) => sent(await body(), from, accounts.askForNewPassword),
    link: async (body) => {
      const read = textsIn(await body(), ["link"]);
      const outcome = read.ok ? await accounts.lookAt(read.texts.link) : read;
      return outcome.ok
        ? { ok: true, data: { for: outcome.for, address: outcome.address } }
        : withText(outcome, failedTexts.link);
    },
    finish: async (body, older, from) => {
      const read = textsIn(await body(), ["link", "password"]);
      const outcome = read.ok ? await accounts.finish(read.texts.link, read.texts.password, from, older[0]) : read;
      return withText(await signedIn(outcome, older), failedTexts.link);
    },
    "sign-in": async (body, older, from) => {
      const read = textsIn(await body(), ["address", "password"]);
      const outcome = read.ok ? await accounts.signIn(read.texts.address, read.texts.password, from, older[0]) : read;
      return withText(await signedIn(outcome, older), failedTexts.password);
    },
    "sign-out": async (body, older) => {
      const read = textsIn(await body(), []);
      if (!read.ok) {
        return read;
      }
      await signOutAll(older);
      return { ok: true, data: { signedOut: true }, cookies: [cookie.gone] };
    },
  };
}

/** The request, which hears the code if the answer says no. */
export interface AnsweredRequest {
  readonly exchange: Exchange;
  readonly number: string;
  failure: string | undefined;
  /** Who is signed in, for the line that a developer sees. */
  user?: string | undefined;
}

export function makeAnswer(options: AnswerOptions) {
  const { cookie, known, me, senderOf, body: limits, report, whyRefused } = options;
  const ways = waysOf(options);

  return async ({ address, request, headers }: SigningIn, running: AnsweredRequest): Promise<void> => {
    const { exchange, number } = running;
    const unexpected = (error: unknown) => report({ event: "system.unexpected", request: number, error });
    const way = addresses.find((name) => name === address);
    const { bytes, json } = bodyOf(exchange.incoming, limits, () => exchange.goOn());
    /** Signing out needs no body, and so no type of one. */
    const read = async () => (way === "sign-out" && (await bytes()).length === 0 ? {} : json());

    const method = address === signedInAddress ? "GET" : "POST";
    const answered = async (): Promise<Done> => {
      if (address === signedInAddress && request.method === method) {
        return me(request, (user) => {
          running.user = user;
        });
      }
      if (request.method !== method) {
        return { ok: false, code: "request.wrong_method" };
      }
      if (way === undefined) {
        return { ok: false, code: "request.unknown_address" };
      }
      const secrets = cookie.secretsIn(request);
      const browser = known.valueIn(request);
      const from = { sender: senderOf(exchange), ...(browser !== undefined && { known: browser }) };
      return secrets.length > mostCookies[way]
        ? { ok: false, code: "auth.required", message: twice }
        : ways[way](read, [...new Set(secrets)], from);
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
    running.failure = done.ok ? undefined : done.code;
    await exchange.send(
      done.ok ? success(done, headers) : refusal(withReason(done, whyRefused), headers, { number, method }),
    );
  };
}

type Headers = Readonly<Record<string, string>>;

const success = ({ data, cookies }: { readonly data: object; readonly cookies?: string[] }, headers: Headers) => ({
  status: 200,
  headers: {
    ...{ ...headersOfAll, ...headers, "content-type": "application/json" },
    ...(cookies && { "set-cookie": cookies }),
  },
  body: JSON.stringify({ data }),
});

/** It never sets a cookie. After a sign-out that failed, the browser still has its own, and can try again. */
function refusal(
  failure: Failure,
  headers: Headers,
  { number, method }: { readonly number: string; readonly method: string },
) {
  const answer = problemOf(failure, { request: number });
  const allow = failure.code === "request.wrong_method" ? { allow: method } : {};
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
