// Signs somebody up with an address, a link and a password (RFC 45 rules 7 to 12 and 15 to 17, RFC 52 rules 10, 12 and 13).
import { DatabaseError } from "@unpublished/database";
import { newKnown } from "./known.ts";
import { limitOf, networkOf, tryOnce } from "./limits.ts";
import { newLink } from "./new-link.ts";
import { type AccountMail, addressOf, failed, limited, mostMails, type Outcome, wrongAddress } from "./outcome.ts";
import type { AccountOptions, From } from "./sign-in.ts";
import { askProvider, type SignedIn, savingSignIn } from "./store.ts";

/**
 * For a taken address, there is a link too, and nobody gets it. At the limit of the address nothing is written, so the
 * last link stays good.
 */
export async function askToSignUp(
  { tables, tries, keys, signUpsPerNetwork }: AccountOptions,
  given: string,
  { sender }: From,
): Promise<Outcome<{ readonly mail?: AccountMail }>> {
  const to = addressOf(given);
  if (to === undefined) {
    return wrongAddress;
  }
  const ofSender = await limitOf(keys.tries, "sign-ups", networkOf(sender), signUpsPerNetwork);
  if ((await tryOnce(tries, [ofSender])) === "reached") {
    return limited;
  }
  if ((await tryOnce(tries, [await limitOf(keys.tries, "sign-up", to, mostMails)])) === "reached") {
    return { ok: true };
  }
  // Counted for a free address too, where it decides nothing: so both take equally long.
  const told = await tryOnce(tries, [await limitOf(keys.tries, "taken", to, 1)]);
  const { link, hasUser } = await newLink(tables, "sign-up", to);
  if (!hasUser) {
    return { ok: true, mail: { mail: "sign-up", to, link } };
  }
  return { ok: true, ...(told !== "reached" && { mail: { mail: "sign-up-taken", to } }) };
}

/** Thrown to undo all of it, so that the link is still there (rule 10). */
const taken = new Error("This address has a user.");

/** `link` is one of the kind `sign-up`, and `password` fits. */
export async function finishSignUp(
  { tables, comingIn, check, keys }: AccountOptions,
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
      let hash = "";
      const own = {
        ...rows,
        setPassword: async (user: string, given: string) => {
          await rows.setPassword(user, given);
          hash = given;
        },
        addSignIn: savingSignIn(rows, older, comingIn),
        addUser: (given: string) => rows.addUser(given).catch(isTaken),
      };
      const signedIn = await askProvider(own, (store) => check.signUp({ store, address, password }));
      if (signedIn === undefined) {
        throw taken;
      }
      return { ok: true as const, ...signedIn, known: await newKnown(keys.known, address, hash) };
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
