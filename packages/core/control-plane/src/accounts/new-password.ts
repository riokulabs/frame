// Gives somebody a new password who has forgotten theirs (RFC 51 rules 16 to 19, RFC 52 rule 10).
import { randomBytes } from "node:crypto";
import type { Accounts as AccountTables } from "@unpublished/database";
import { newKnown } from "./known.ts";
import { newLink } from "./new-link.ts";
import { type AccountMail, failed, type Outcome } from "./outcome.ts";
import type { AccountOptions } from "./sign-in.ts";
import { newHash, type SignedIn } from "./store.ts";

/** For an unknown address, there is a link too, and nobody gets it. */
export async function askForNewPassword(
  tables: AccountTables,
  given: string,
): Promise<Outcome<{ readonly mail?: AccountMail }>> {
  const made = await newLink(tables, "new-password", given);
  if (!made.ok) {
    return made;
  }
  const { address: to, link, hasUser } = made;
  return { ok: true, ...(hasUser && { mail: { mail: "new-password", to, link } }) };
}

/** `link` is one of the kind `new-password`, and `password` fits. Every older sign-in of the user ends with it. */
export async function changePassword(
  { tables, check, keys }: AccountOptions,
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
    const known = await newKnown(keys.known, found.address, hash);
    const mail = { mail: "password-changed", to: found.address } as const;
    return { ok: true as const, user: user.id, secret, known, mail };
  });
}
