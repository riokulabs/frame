// What the five mails say (RFC 51, rules 8 to 10). Nothing from a request stands in them but the address, which was tested.

export type MailText =
  | { readonly mail: "sign-up" | "new-password"; readonly to: string; readonly link: string }
  | { readonly mail: "sign-up-taken" | "password-changed" | "test"; readonly to: string };

export interface Words {
  readonly subject: string;
  readonly text: string;
}

/** `page` is the address of the page that takes a link, up to and with the `#`. Without it, the mail has only the code. */
export function wordsOf(mail: MailText, name: string, page: string | undefined): Words {
  const [subject, ...parts] = partsOf(mail, page);
  return { subject: `${name}: ${subject}`, text: `${parts.join("\n\n")}\n` };
}

function partsOf(mail: MailText, page: string | undefined): [subject: string, ...parts: string[]] {
  const { to } = mail;
  switch (mail.mail) {
    case "sign-up":
      return [
        "confirm your address",
        `Somebody wants to sign up with ${to}. ${ask(page, "7 days")}`,
        `${page ?? ""}${mail.link}`,
        "If it was not you, do nothing.",
      ];
    case "new-password":
      return [
        "choose a new password",
        `Somebody asked for a new password for ${to}. ${ask(page, "an hour")}`,
        `${page ?? ""}${mail.link}`,
        "If it was not you, do nothing. Your password stays as it is.",
      ];
    case "sign-up-taken":
      return [
        "you have an account already",
        `Somebody wanted to sign up with ${to}. This address has an account already, and nothing was changed.`,
        "If it was you, sign in. If you forgot your password, ask for a new one.",
        "If it was not you, do nothing.",
      ];
    case "password-changed":
      return [
        "your password was changed",
        `The password for ${to} was changed, and every older sign-in has ended.`,
        "If it was not you, ask for a new password at once.",
      ];
    case "test":
      return ["a test", `This is a test for ${to}. The mail server takes the mails of this app.`];
  }
}

function ask(page: string | undefined, time: string): string {
  return page === undefined
    ? `If it was you, this is the code. It counts for ${time}:`
    : `If it was you, open this within ${time}:`;
}
