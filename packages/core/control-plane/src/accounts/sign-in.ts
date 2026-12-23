// Signs somebody in with an address and a password (RFC 45 rules 17, 19 and 20).
import type { PasswordCheck } from "@unpublished/contracts";
import type { Accounts as AccountTables } from "@unpublished/database";
import { addressOf, failed, type Outcome, wrongAddress } from "./outcome.ts";
import { askProvider, type SignedIn } from "./store.ts";

export interface AccountOptions {
  /** Those of the directory. */
  readonly tables: AccountTables;
  readonly check: PasswordCheck;
}

/** In UTF-16 units. A longer one would only cost the time of a hash. */
export const longestPassword = 512;

/** `older` is the secret that this browser had until now. It ends with the new sign-in, and stays if there is none. */
export async function signIn(
  { tables, check }: AccountOptions,
  given: string,
  password: string,
  older: string | undefined,
): Promise<Outcome<SignedIn>> {
  const address = addressOf(given);
  if (address === undefined) {
    return wrongAddress;
  }
  if (password.length > longestPassword) {
    return failed;
  }
  // No transaction around the call: while the provider computes a hash, it holds no connection (rule 32).
  const addSignIn = (user: string, secret: string) =>
    tables.transaction(async (rows) => {
      await rows.addSignIn(user, secret);
      if (older !== undefined) {
        await rows.removeSignIn(older);
      }
    });
  const signedIn = await askProvider({ ...tables, addSignIn }, (store) => check.signIn({ store, address, password }));
  return signedIn === undefined ? failed : { ok: true, ...signedIn };
}
