// Gives somebody a new password who has forgotten theirs (RFC 51 rules 16 to 19, RFC 52 rules 10 and 14).
import { randomBytes } from "node:crypto";
import { comeIn } from "./come-in.ts";
import { newKnown } from "./known.ts";
import { limitOf, networkOf, tryOnce } from "./limits.ts";
import { newLink } from "./new-link.ts";
import { type AccountMail, addressOf, failed, limited, mostMails, type Outcome, wrongAddress } from "./outcome.ts";
import type { AccountOptions, From } from "./sign-in.ts";
import { newHash, type SignedIn } from "./store.ts";

/**
 * For an unknown address, there is a link too, and nobody gets it. At the limit of the address nothing is written, so the
 * last link stays good.
 */
export async function askForNewPassword(
  { tables, tries, keys, failuresPerNetwork }: AccountOptions,
  given: string,
  { sender }: From,
): Promise<Outcome<{ readonly mail?: AccountMail }>> {
  const to = addressOf(given);
  if (to === undefined) {
    return wrongAddress;
  }
  const ofSender = await limitOf(keys.tries, "network", networkOf(sender), failuresPerNetwork);
  if ((await tryOnce(tries, [ofSender])) === "reached") {
    return limited;
  }
  if ((await tryOnce(tries, [await limitOf(keys.tries, "new-password", to, mostMails)])) === "reached") {
    return { ok: true };
  }
  const { link, hasUser } = await newLink(tables, "new-password", to);
  return { ok: true, ...(hasUser && { mail: { mail: "new-password", to, link } }) };
}

/** `link` is one of the kind `new-password`, and `password` fits. Every older sign-in of the user ends with it. */
export async function changePassword(
  { tables, comingIn, check, keys }: AccountOptions,
  link: string,
  password: string,
  older: string | undefined,
): Promise<Outcome<SignedIn & { readonly mail: AccountMail }>> {
  const hash = await newHash(check, password); // Before the transaction, so that it holds no connection.
  const secret = randomBytes(32).toString("base64url");
  return tables.transaction(async (rows) => {
    const found = await rows.useLink(link);
    const user = found && (await rows.userByAddress(found.address));
    if (found === undefined || user === undefined) {
      return failed;
    }
    // First the hash: a sign-in with the old one waits for this row, or is there already and goes too (rule 18).
    await rows.setPassword(user.id, hash);
    await rows.removeSignInsOf(user.id);
    if (older !== undefined) {
      await rows.removeSignIn(older); // It can be one of somebody else, who used this browser before.
    }
    await rows.addSignIn(user.id, secret);
    await comeIn(rows, user.id, comingIn);
    const known = await newKnown(keys.known, found.address, hash);
    const mail = { mail: "password-changed", to: found.address } as const;
    return { ok: true as const, user: user.id, secret, known, mail };
  });
}
