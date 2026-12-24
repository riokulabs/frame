// What a link is for, and what is done with it (RFC 45 rules 10, 11 and 17, RFC 51 rule 17, RFC 52 rule 17).
import type { Accounts as AccountTables, LinkKind } from "@unpublished/database";
import { changePassword } from "./new-password.ts";
import { type AccountMail, failed, fits, type Outcome, wrongPassword } from "./outcome.ts";
import { tooEasy } from "./passwords.ts";
import type { AccountOptions } from "./sign-in.ts";
import { finishSignUp } from "./sign-up.ts";
import type { SignedIn } from "./store.ts";

export async function lookAt(
  tables: AccountTables,
  link: string,
): Promise<Outcome<{ readonly for: LinkKind; readonly address: string }>> {
  const found = await tables.findLink(link);
  return found === undefined ? failed : { ok: true, for: found.kind, address: found.address };
}

export async function finish(
  options: AccountOptions,
  link: string,
  password: string,
  older: string | undefined,
): Promise<Outcome<SignedIn & { readonly mail?: AccountMail }>> {
  if (!fits(password)) {
    return wrongPassword;
  }
  // The kind of a link never changes. Whether it still counts is asked once more when it is used.
  const found = await options.tables.findLink(link);
  if (found === undefined) {
    return failed;
  }
  // Only now, so that a link that does not count says nothing about the password. The link stays good.
  const refusal = tooEasy(password, found.address, options.app);
  if (refusal !== undefined) {
    return refusal;
  }
  const use = found.kind === "sign-up" ? finishSignUp : changePassword;
  return use(options, link, password, older);
}
