// Asks the provider about a password, and gives it what it needs of the tables for this one call (RFC 45 rules 20, 32 and 33).
import { type AccountStore, type PasswordCheck, safeText } from "@unpublished/contracts";
import type { AccountRows } from "@unpublished/database";
import { type ComingIn, comeIn } from "./come-in.ts";

interface NewSignIn {
  readonly user: string;
  readonly secret: string;
}
export interface SignedIn extends NewSignIn {
  /** For the cookie of a known browser (RFC 52 rule 10). */
  readonly known: string;
}
type Rows = Pick<AccountRows, "userByAddress" | "addUser" | "setPassword" | "addSignIn">;

/**
 * Saves a sign-in. `older` is the secret that this browser had until now, and it ends with that. Whoever was
 * never a member comes in with it.
 */
export const savingSignIn =
  (
    rows: Pick<AccountRows, "addSignIn" | "removeSignIn" | "inWorkspace">,
    older: string | undefined,
    comingIn: ComingIn | undefined,
  ): Rows["addSignIn"] =>
  async (user, secret) => {
    await rows.addSignIn(user, secret);
    if (older !== undefined) {
      await rows.removeSignIn(older);
    }
    await comeIn(rows, user, comingIn);
  };

/** `undefined`: the provider said no. */
export async function askProvider(
  rows: Rows,
  ask: (store: AccountStore) => Promise<string | undefined>,
): Promise<NewSignIn | undefined> {
  const call = new Call(rows);
  let secret: string | undefined;
  let thrown: { readonly error: unknown } | undefined;
  try {
    secret = await ask(call.store);
  } catch (error) {
    thrown = { error };
  }
  await call.end();
  if (thrown !== undefined) {
    throw failedWith(thrown.error);
  }
  if (secret === undefined) {
    return undefined;
  }
  const user = call.signIns.get(secret);
  if (user === undefined) {
    throw new Error("The provider of core.auth gave a secret, but made no sign-in with it.");
  }
  return { user, secret };
}

/** The hash of a new password, from the provider (RFC 51 rule 19). */
export async function newHash({ hash }: PasswordCheck, password: string): Promise<string> {
  let made: unknown;
  try {
    made = await hash({ password });
  } catch (error) {
    throw failedWith(error);
  }
  if (typeof made !== "string" || made === "" || made === password) {
    throw new Error("The provider of core.auth gave no hash for a new password.");
  }
  return made;
}

/** Without the error itself: its text could hold an address or the password. */
const failedWith = (error: unknown) => new Error(`The provider of core.auth failed with ${nameOf(error)}.`);

const nameOf = (error: unknown) => (error instanceof Error ? safeText(error.name) : `a ${typeof error}`);

class Call {
  readonly store: AccountStore;
  /** From the secret to the ID of the user. */
  readonly signIns = new Map<string, string>();
  readonly #running: Promise<unknown>[] = [];
  #failure: { readonly error: unknown } | undefined;
  #hasEnded = false;

  constructor(rows: Rows) {
    this.store = {
      userByAddress: this.#during((address: string) => rows.userByAddress(address)),
      makeUser: this.#during((address: string) => rows.addUser(address)),
      setPassword: this.#during((user: string, hash: string) => rows.setPassword(user, hash)),
      makeSignIn: this.#during(async (user: string, secret: string) => {
        await rows.addSignIn(user, secret);
        this.signIns.set(secret, user);
      }),
    };
  }

  /** Waits for what the provider did not wait for. An error of the tables counts, whatever the provider made of it. */
  async end(): Promise<void> {
    this.#hasEnded = true;
    await Promise.allSettled(this.#running);
    if (this.#failure !== undefined) {
      throw this.#failure.error;
    }
  }

  #during<Given extends unknown[], T>(work: (...given: Given) => Promise<T>): (...given: Given) => Promise<T> {
    const run = async (given: Given) => {
      try {
        return await work(...given);
      } catch (error) {
        this.#failure ??= { error };
        throw error;
      }
    };
    return (...given) => {
      if (this.#hasEnded) {
        return Promise.reject(new TypeError("This store belongs to a call that has ended. Each call brings its own."));
      }
      const running = run(given);
      // Without this, an error that the provider does not wait for would end the whole server.
      running.catch(() => {});
      this.#running.push(running);
      return running;
    };
  }
}
