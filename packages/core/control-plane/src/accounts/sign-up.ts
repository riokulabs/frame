// Signs somebody up with an address, a link and a password (RFC 45 rules 7 to 12 and 15 to 17).
import { type Accounts as AccountTables, DatabaseError } from "@unpublished/database";
import { newLink } from "./new-link.ts";
import { type AccountMail, failed, type Outcome } from "./outcome.ts";
import type { AccountOptions } from "./sign-in.ts";
import { askProvider, endingOlder, type SignedIn } from "./store.ts";

/** For a taken address, there is a link too, and nobody gets it. */
export async function askToSignUp(
  tables: AccountTables,
  given: string,
): Promise<Outcome<{ readonly mail: AccountMail }>> {
  const made = await newLink(tables, "sign-up", given);
  if (!made.ok) {
    return made;
  }
  const { address: to, link, hasUser } = made;
  return { ok: true, mail: hasUser ? { mail: "sign-up-taken", to } : { mail: "sign-up", to, link } };
}

/** Thrown to undo all of it, so that the link is still there (rule 10). */
const taken = new Error("This address has a user.");

/** `link` is one of the kind `sign-up`, and `password` fits. */
export async function finishSignUp(
  { tables, check }: AccountOptions,
  link: string,
  password: string,
  older: string | undefined,
): Promise<Outcome<SignedIn>> {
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
