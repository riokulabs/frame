// The door of this folder: signing up, in and out with a password, and who asks (RFC 45).
import { DatabaseError } from "@unpublished/database";
import { WorkspaceError } from "../find.ts";
import { addressOf, type Outcome } from "./outcome.ts";
import { type AccountOptions, signIn } from "./sign-in.ts";
import { type AccountMail, askToSignUp, finish, lookAt } from "./sign-up.ts";
import type { SignedIn } from "./store.ts";

export type { Outcome } from "./outcome.ts";
export type { AccountOptions } from "./sign-in.ts";
export type { AccountMail } from "./sign-up.ts";
export type { SignedIn } from "./store.ts";

/** Each one rejects with a `WorkspaceError` if the database cannot be asked, and never answers "nobody" then. */
export interface Accounts {
  /** Makes a link, which replaces the older one. The answer must not say whether the mail has it. */
  askToSignUp(address: string): Promise<Outcome<{ readonly mail: AccountMail }>>;
  /** What a link is for. It changes nothing. */
  lookAt(link: string): Promise<Outcome<{ readonly for: "sign-up"; readonly address: string }>>;
  /** Uses the link, makes the user and the password, and signs the person in: all of it or nothing. */
  finish(link: string, password: string, older?: string): Promise<Outcome<SignedIn>>;
  /** `older` is the secret that the browser had until now. It ends with this. */
  signIn(address: string, password: string, older?: string): Promise<Outcome<SignedIn>>;
  /** Succeeds also when nobody was signed in with it. */
  signOut(secret: string): Promise<void>;
  /** `undefined`: unknown, closed or ended. */
  whoAsks(secret: string): Promise<{ readonly user: string } | undefined>;
  /** The ID of a user. For code of the operator alone: no action, edge or plugin may get this (rule 41). */
  userOf(address: string): Promise<string | undefined>;
}

export function makeAccounts(options: AccountOptions): Accounts {
  const { tables } = options;
  return {
    askToSignUp: (address) => asking(() => askToSignUp(tables, address)),
    lookAt: (link) => asking(() => lookAt(tables, link)),
    finish: (link, password, older) => asking(() => finish(options, link, password, older)),
    signIn: (address, password, older) => asking(() => signIn(options, address, password, older)),
    signOut: (secret) => asking(() => tables.removeSignIn(secret)),
    whoAsks: (secret) =>
      asking(async () => {
        const user = await tables.userOfSignIn(secret);
        return user === undefined ? undefined : { user };
      }),
    userOf: (given) =>
      asking(async () => {
        const address = addressOf(given);
        return address === undefined ? undefined : (await tables.userByAddress(address))?.id;
      }),
  };
}

const away: ReadonlySet<string> = new Set(["database.unavailable", "database.conflict"]);

async function asking<T>(ask: () => Promise<T>): Promise<T> {
  try {
    return await ask();
  } catch (error) {
    throw error instanceof DatabaseError && away.has(error.code) ? new WorkspaceError(error) : error;
  }
}
