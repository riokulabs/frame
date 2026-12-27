// Lets people sign up and in, in an app that runs: joins the plugin that the app chose for that, the tables of the
// framework, and the window (RFC 45 rules 1, 2, 13 and 14, RFC 51 rules 4 and 8 to 10, RFC 52 rule 6).
import { safeText } from "@unpublished/contracts";
import {
  type AccountMail,
  isWorkspaceName,
  makeAccounts,
  readSignIn,
  removeEndedTries,
  sealSignIn,
  shownMember,
  WorkspaceError,
} from "@unpublished/control-plane";
import { accountsOf, triesOf } from "@unpublished/database";
import type { ServerOptions } from "@unpublished/http";
import { authProviderOf } from "@unpublished/kernel";
import type { PreparedApp } from "../prepare/prepare.ts";
import { togetherNow } from "./look.ts";
import type { ServedDatabase } from "./open.ts";
import { arriveAt, type Entrance, enterQueue, heardOfCaller } from "./queues.ts";
import { reached } from "./reached.ts";
import type { ShownMail } from "./report.ts";

interface SigningIn extends NonNullable<ServerOptions<unknown>["signingIn"]> {
  /** Nothing of it goes on after this. */
  readonly end: () => void;
}

/** Undefined when the app chose no provider, or has no database to keep people in. Then nobody can sign in. */
export function signingInOf(
  { app, roles }: PreparedApp,
  open: ServedDatabase | undefined,
  entrance: Entrance,
  tell: (mail: ShownMail) => void,
): SigningIn | undefined {
  const check = authProviderOf(app);
  const { accountKeys: keys, control } = open ?? {};
  if (check === undefined || open === undefined || keys === undefined || control === undefined) {
    return undefined;
  }
  // `userOf` is for the operator alone (rule 41).
  const tries = triesOf(control);
  const role = app.core.get<string | undefined>("signUpRole");
  const {
    userOf: _,
    whoAskEach,
    ...accounts
  } = makeAccounts({
    ...{ tables: accountsOf(control), tries, keys, check, app: app.config.app },
    failuresPerNetwork: app.core.get<number>("failuresPerNetwork"),
    signUpsPerNetwork: app.core.get<number>("signUpsPerNetwork"),
    ...(role !== undefined && { comingIn: { role, workspace: async () => (await open.find("only"))?.id } }),
  });
  return {
    end: removeEndedTries(tries),
    accounts: { ...accounts, ...sealed({ ...accounts, whoAskEach }, open, entrance) },
    sendMail: async (mail) => tell(shownMail(app.config.app, mail)),
    async seenMember(user, workspaceId) {
      if (!(await arriveAt(workspaceId))) {
        throw new WorkspaceError(undefined);
      }
      const found = await reached(open.database.read(workspaceId, (session) => shownMember(session, user, roles)));
      heardOfCaller(found === undefined ? "not here" : "counts", workspaceId);
      return found;
    },
  };
}

type Accounts = SigningIn["accounts"];

/** The cookie has a seal on its secret. The tables and the provider know only the secret. */
export function sealed(
  { finish, signIn, signOut, whoAsks, whoAskEach }: Accounts & Pick<ReturnType<typeof makeAccounts>, "whoAskEach">,
  { tokenKeys: keys }: Pick<ServedDatabase, "tokenKeys">,
  entrance: Entrance,
): Pick<Accounts, "finish" | "signIn" | "signOut" | "whoAsks"> {
  const secretIn = (text: string | undefined) =>
    text === undefined ? undefined : readSignIn(text, keys.counting).secret;
  const withSeal = <Given extends { readonly secret: string }>(given: Given): Given => ({
    ...given,
    secret: sealSignIn(given.secret, keys.forSignIn),
  });
  return {
    async finish(link, password, from, older) {
      const outcome = await finish(link, password, from, secretIn(older));
      return outcome.ok ? withSeal(outcome) : outcome;
    },
    async signIn(address, password, from, older) {
      const outcome = await signIn(address, password, from, secretIn(older));
      return outcome.ok ? withSeal(outcome) : outcome;
    },
    signOut: (text) => signOut(readSignIn(text, keys.counting).secret),
    async whoAsks(text, names) {
      await keys.ready();
      const { secret, isSealed } = readSignIn(text, keys.counting);
      const caller = { secret, workspaceId: wayOfNaming(names), seal: isSealed ? "sign-in" : "none" } as const;
      if (!(await enterQueue(entrance, caller))) {
        throw new WorkspaceError(undefined);
      }
      try {
        const together = togetherNow();
        const found = await reached(together ? together.ask("sign-in", secret, whoAskEach) : whoAsks(secret, names));
        if (found === undefined) {
          heardOfCaller("ended");
        }
        return found;
      } catch (error) {
        heardOfCaller(undefined);
        throw error;
      }
    },
  };
}

/** All that no company can be called is the same, so nobody can fill the memory with long names. */
const wayOfNaming = (names: readonly (string | undefined)[]): string =>
  JSON.stringify(names.map((name) => (name === undefined || isWorkspaceName(name) ? name : "")));

/** In development no mail is sent. The code lets somebody in, so it stands here and in no log. */
function shownMail(app: string, mail: AccountMail): ShownMail {
  const [subject = "", ...lines] = textOf(safeText(app), mail);
  return { to: mail.to, subject, text: lines.join("\n") };
}

/** The subject, and then the lines (RFC 51 rules 8 and 9). */
function textOf(app: string, mail: AccountMail): readonly string[] {
  switch (mail.mail) {
    case "sign-up":
      return [`Sign up for ${app}`, `Your code: ${mail.link}`, "It counts once, for 7 days."];
    case "sign-up-taken":
      return [
        `You have an account for ${app} already`,
        "Somebody asked to sign up with this address. If it was you, sign in. If not, do nothing.",
      ];
    case "new-password":
      return [
        `Choose a new password for ${app}`,
        `Your code: ${mail.link}`,
        "It counts once, for 1 hour. If you did not ask for it, do nothing. Your password stays as it is.",
      ];
    case "password-changed":
      return [
        `Your password for ${app} was changed`,
        "Whoever was signed in with the old one is signed out. If it was not you, ask for a new password now.",
      ];
  }
}
