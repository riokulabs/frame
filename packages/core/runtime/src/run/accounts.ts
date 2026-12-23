// Lets people sign up and in, in an app that runs: joins the plugin that the app chose for that, the tables of the
// framework, and the window (RFC 45 rules 1, 2, 13 and 14, RFC 51 rules 4 and 8 to 10).
import { safeText } from "@unpublished/contracts";
import { type AccountMail, makeAccounts } from "@unpublished/control-plane";
import { accountsOf } from "@unpublished/database";
import type { ServerOptions } from "@unpublished/http";
import { authProviderOf } from "@unpublished/kernel";
import type { PreparedApp } from "../prepare/prepare.ts";
import type { OpenApp } from "./open.ts";
import { write } from "./report.ts";

type SigningIn = NonNullable<ServerOptions<unknown>["signingIn"]>;

/** Undefined when the app chose no provider, or has no database to keep people in. Then nobody can sign in. */
export function signingInOf({ app }: PreparedApp, open: OpenApp | undefined): SigningIn | undefined {
  const check = authProviderOf(app);
  if (check === undefined || open === undefined) {
    return undefined;
  }
  // With one workspace, the directory stands in the database of the app. `userOf` is for the operator alone (rule 41).
  const { userOf: _, ...accounts } = makeAccounts({ tables: accountsOf(open.database), check });
  return {
    accounts,
    sendMail: async (mail) => write(2, inWindow(app.config.app, mail)), // Standard error is no log (RFC 31 rule 13).
  };
}

/** In development no mail is sent. The code lets somebody in, so it stands here and in no log. */
function inWindow(app: string, { to, link }: AccountMail): string {
  const [subject, ...lines] =
    link === undefined
      ? [
          `You have an account for ${safeText(app)} already`,
          "Somebody asked to sign up with this address. If it was you, sign in. If not, do nothing.",
        ]
      : [`Sign up for ${safeText(app)}`, `Your code: ${link}`, "It counts once, for 7 days."];
  return `Mail to ${safeText(to)}: ${subject}\n${lines.map((line) => `  ${line}\n`).join("")}`;
}
