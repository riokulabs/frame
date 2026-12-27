// The door of this folder: signing up, in and out with a password, and who asks (RFC 45, RFC 52).
import { DatabaseError } from "@unpublished/database";
import { WorkspaceError } from "../find.ts";
import { finish, lookAt } from "./links.ts";
import { askForNewPassword } from "./new-password.ts";
import { addressOf } from "./outcome.ts";
import { Places } from "./places.ts";
import { type AccountOptions, type From, signIn } from "./sign-in.ts";
import { askToSignUp } from "./sign-up.ts";

export { networkOf, removeEndedTries } from "./limits.ts";
export type { AccountMail, Outcome } from "./outcome.ts";
export type { AccountOptions, From } from "./sign-in.ts";
export { readSignIn, sealSignIn } from "./sign-in-seal.ts";
export type { SignedIn } from "./store.ts";
export type Accounts = ReturnType<typeof makeAccounts>;

/** Each function rejects with a `WorkspaceError` if the database cannot be asked, and never answers "nobody" then. */
export function makeAccounts(options: AccountOptions) {
  const { tables } = options;
  const parts = { ...options, places: new Places() };
  return {
    /** Makes a link, which replaces the older one. The answer must not say whether there is a mail, or what is in it. */
    askToSignUp: (address: string, from: From) => asking(() => askToSignUp(options, address, from)),
    /** The same for a new password. Without `mail`, nobody has the address, or it is at its limit, and the answer must not say so. */
    askForNewPassword: (address: string, from: From) => asking(() => askForNewPassword(options, address, from)),
    /** What a link is for. It changes nothing. */
    lookAt: (link: string) => asking(() => lookAt(tables, link)),
    /** Uses the link, saves the password, for a new user too, and signs the person in: all of it or nothing. */
    finish: (link: string, password: string, from: From, older?: string) =>
      asking(() => finish(parts, link, password, from, older)),
    /** `older` is the secret that the browser had until now. It ends with this. */
    signIn: (address: string, password: string, from: From, older?: string) =>
      asking(() => signIn(parts, address, password, from, older)),
    /** Succeeds also when nobody was signed in with it. */
    signOut: (secret: string) => asking(() => tables.removeSignIn(secret)),
    /** `undefined`: unknown, closed or ended. */
    whoAsks: (secret: string) => asking(() => tables.findSignIn(secret)),
    /** The same for up to 200, in their order. */
    whoAskEach: (secrets: readonly string[]) => asking(() => tables.findSignIns(secrets)),
    userOf: (given: string) => userOf(tables, given),
  };
}

/** The ID of a user. For code of the operator alone: no action, edge or plugin may get this (rule 41). */
export const userOf = (tables: Pick<AccountOptions["tables"], "userByAddress">, given: string) =>
  asking(async () => {
    const address = addressOf(given);
    return address === undefined ? undefined : (await tables.userByAddress(address))?.id;
  });

const away: ReadonlySet<string> = new Set(["database.unavailable", "database.conflict"]);

async function asking<T>(ask: () => Promise<T>): Promise<T> {
  try {
    return await ask();
  } catch (error) {
    throw error instanceof DatabaseError && away.has(error.code) ? new WorkspaceError(error) : error;
  }
}
