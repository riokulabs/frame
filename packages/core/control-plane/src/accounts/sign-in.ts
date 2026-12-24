// Signs somebody in with an address and a password (RFC 45 rules 17, 19 and 20).
import type { PasswordCheck } from "@unpublished/contracts";
import type { AccountRows, Accounts as AccountTables } from "@unpublished/database";
import { addressOf, failed, longestPassword, type Outcome, wrongAddress } from "./outcome.ts";
import { askProvider, endingOlder, type SignedIn } from "./store.ts";

export interface AccountOptions {
  /** Those of the directory. */
  readonly tables: AccountTables;
  readonly check: PasswordCheck;
  /** The name of the app, as people see it. Nobody may take it for a password. */
  readonly app: string;
}

/** Thrown to save nothing: the password that was tested is not that of the user any more. */
const changed = new Error("The password was replaced.");

/**
 * The tables for one sign-in. What it saves counts only if the user still has the hash that the provider got to test
 * (RFC 51 rule 18).
 */
function guarded(tables: AccountTables, older: string | undefined) {
  const tested = new Map<string, string | undefined>();
  const saving = (user: string, save: (rows: AccountRows) => Promise<void>) =>
    tables.transaction(async (rows) => {
      if ((await rows.lockPassword(user)) !== tested.get(user)) {
        throw changed;
      }
      await save(rows);
    });
  return {
    ...tables,
    userByAddress: async (address: string) => {
      const found = await tables.userByAddress(address);
      if (found !== undefined) {
        tested.set(found.id, found.passwordHash);
      }
      return found;
    },
    setPassword: async (user: string, hash: string) => {
      await saving(user, (rows) => rows.setPassword(user, hash));
      tested.set(user, hash);
    },
    addSignIn: (user: string, secret: string) => saving(user, (rows) => endingOlder(rows, older)(user, secret)),
  };
}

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
  try {
    const signedIn = await askProvider(guarded(tables, older), (store) => check.signIn({ store, address, password }));
    return signedIn === undefined ? failed : { ok: true, ...signedIn };
  } catch (error) {
    if (error === changed) {
      return failed;
    }
    throw error;
  }
}
