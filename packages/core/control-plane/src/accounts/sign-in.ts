// Signs somebody in with an address and a password (RFC 45 rules 17, 19 and 20, RFC 52 rules 8 to 11 and 18).
import type { webcrypto } from "node:crypto";
import type { PasswordCheck } from "@unpublished/contracts";
import type { AccountRows, Accounts as AccountTables, Tries } from "@unpublished/database";
import type { ComingIn } from "./come-in.ts";
import { browserIn, newKnown } from "./known.ts";
import { type Limit, limitOf, networkOf, tryOnce } from "./limits.ts";
import { addressOf, busy, failed, limited, longestPassword, type Outcome, wrongAddress } from "./outcome.ts";
import type { Places } from "./places.ts";
import { askProvider, type SignedIn, savingSignIn } from "./store.ts";

export interface AccountOptions {
  /** Those of the directory. */
  readonly tables: AccountTables;
  readonly check: PasswordCheck;
  /** The name of the app, as people see it. Nobody may take it for a password. */
  readonly app: string;
  /** Those of the directory. */
  readonly tries: Tries;
  /** Each for HMAC with SHA-256, made from `core.appKey` for the purposes `tries` and `known-browser`. */
  readonly keys: { readonly tries: webcrypto.CryptoKey; readonly known: webcrypto.CryptoKey };
  /** `core.failuresPerNetwork`. */
  readonly failuresPerNetwork: number;
  /** `core.signUpsPerNetwork`. */
  readonly signUpsPerNetwork: number;
  /** Absent: signing in makes nobody a member. */
  readonly comingIn?: ComingIn | undefined;
}
/** With what all calls in a process share. */
export interface AccountParts extends AccountOptions {
  readonly places: Places;
}

/** From where somebody asks. */
export interface From {
  readonly sender: string;
  /** The value of the cookie of a known browser, if there is exactly one. */
  readonly known?: string;
}

const mostFailures = 10;

/** A known browser has a count of its own, so nobody can keep the owner of an account out with wrong passwords. */
async function limitsFor(
  { tables, keys, failuresPerNetwork }: AccountParts,
  address: string,
  { sender, known }: From,
): Promise<readonly Limit[]> {
  if (known !== undefined) {
    const user = await tables.userByAddress(address);
    const browser = await browserIn(keys.known, known, address, user?.passwordHash);
    if (browser !== undefined) {
      return [await limitOf(keys.tries, "browser", browser, mostFailures)];
    }
  }
  return [
    await limitOf(keys.tries, "account", address, mostFailures),
    await limitOf(keys.tries, "network", networkOf(sender), failuresPerNetwork),
  ];
}

/** Thrown to save nothing: the password that was tested is not that of the user any more. */
const changed = new Error("The password was replaced.");

/**
 * The tables for one sign-in. What it saves counts only if the user still has the hash that the provider got to test
 * (RFC 51 rule 18).
 */
function guarded({ tables, comingIn }: Pick<AccountOptions, "tables" | "comingIn">, older: string | undefined) {
  const tested = new Map<string, string | undefined>();
  const saving = (user: string, save: (rows: AccountRows) => Promise<void>) =>
    tables.transaction(async (rows) => {
      if ((await rows.lockPassword(user)) !== tested.get(user)) {
        throw changed;
      }
      await save(rows);
    });
  const store = {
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
    addSignIn: (user: string, secret: string) =>
      saving(user, (rows) => savingSignIn(rows, older, comingIn)(user, secret)),
  };
  /** The one of now, also if the provider replaced it. */
  return { store, hashOf: (user: string) => tested.get(user) ?? "" };
}

/** `older` is the secret that this browser had until now. It ends with the new sign-in, and stays if there is none. */
export async function signIn(
  parts: AccountParts,
  given: string,
  password: string,
  from: From,
  older: string | undefined,
): Promise<Outcome<SignedIn>> {
  const address = addressOf(given);
  if (address === undefined) {
    return wrongAddress;
  }
  const tried = await tryOnce(parts.tries, await limitsFor(parts, address, from));
  if (tried === "reached") {
    return limited;
  }
  if (password.length > longestPassword) {
    return failed;
  }
  const outcome = await parts.places.during(address, networkOf(from.sender), () =>
    testPassword(parts, address, password, older),
  );
  if (outcome === undefined) {
    await tried.undo();
    return busy;
  }
  if (outcome.ok) {
    // The person is signed in already. Rows that cannot be removed now count until they end.
    await tried.undo().catch(() => {});
  }
  return outcome;
}

async function testPassword(
  { tables, comingIn, check, keys }: AccountParts,
  address: string,
  password: string,
  older: string | undefined,
): Promise<Outcome<SignedIn>> {
  const { store: rows, hashOf } = guarded({ tables, comingIn }, older);
  // No transaction around the call: while the provider computes a hash, it holds no connection (rule 32).
  try {
    const signedIn = await askProvider(rows, (store) => check.signIn({ store, address, password }));
    return signedIn === undefined
      ? failed
      : { ok: true, ...signedIn, known: await newKnown(keys.known, address, hashOf(signedIn.user)) };
  } catch (error) {
    if (error === changed) {
      return failed;
    }
    throw error;
  }
}
