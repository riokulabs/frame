// Signs somebody up with an address, a link and a password (RFC 45 rules 7 to 12 and 15 to 17).
import { randomBytes } from "node:crypto";
import { type Accounts as AccountTables, DatabaseError } from "@unpublished/database";
import { addressOf, failed, longestPassword, type Outcome, wrongAddress, wrongPassword } from "./outcome.ts";
import type { AccountOptions } from "./sign-in.ts";
import { askProvider, endingOlder, type SignedIn } from "./store.ts";

/** Without `link`: the address has a user, and somebody tried. */
export interface AccountMail {
  readonly to: string;
  readonly link?: string;
}
type LinkUse = { readonly for: "sign-up"; readonly address: string };

/** For a taken address, the same is done, so that it takes as long. But its link is given to nobody. */
export async function askToSignUp(
  tables: AccountTables,
  given: string,
): Promise<Outcome<{ readonly mail: AccountMail }>> {
  const address = addressOf(given);
  if (address === undefined) {
    return wrongAddress;
  }
  const link = randomBytes(32).toString("base64url");
  const user = await tables.transaction(async (rows) => {
    const found = await rows.userByAddress(address);
    await rows.putLink({ kind: "sign-up", address }, link);
    return found;
  });
  return { ok: true, mail: { to: address, ...(user === undefined && { link }) } };
}

export async function lookAt(tables: AccountTables, link: string): Promise<Outcome<LinkUse>> {
  const found = await tables.findLink(link);
  return found === undefined ? failed : { ok: true, for: found.kind, address: found.address };
}

const shortestPassword = 15;
/** An emoji counts as one character. */
const fits = (password: string) => password.length <= longestPassword && [...password].length >= shortestPassword;

/** Thrown to undo all of it, so that the link is still there (rule 10). */
const taken = new Error("This address has a user.");

export async function finish(
  { tables, check }: AccountOptions,
  link: string,
  password: string,
  older: string | undefined,
): Promise<Outcome<SignedIn>> {
  if (!fits(password)) {
    return wrongPassword;
  }
  try {
    return await tables.transaction(async (rows) => {
      const found = await rows.useLink(link);
      if (found === undefined) {
        return failed;
      }
      const { address } = found;
      const own = {
        ...rows,
        addSignIn: endingOlder(rows, older),
        addUser: (given: string) => rows.addUser(given).catch(isTaken),
      };
      const signedIn = await askProvider(own, (store) => check.signUp({ store, address, password }));
      if (signedIn === undefined) {
        throw taken;
      }
      return { ok: true as const, ...signedIn };
    });
  } catch (error) {
    if (error === taken) {
      return failed;
    }
    throw error;
  }
}

/** Somebody else can make the user after the provider looked. */
function isTaken(error: unknown): never {
  throw error instanceof DatabaseError && error.code === "database.unique" ? taken : error;
}
