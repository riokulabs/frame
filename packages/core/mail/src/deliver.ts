// One mail over one connection to the server of the operator (RFC 51, rules 5 to 7, 11, 23 and 24).
import { createTransport } from "nodemailer";
import { reasonOf, type Sent } from "./reasons.ts";
import type { Words } from "./texts.ts";

export interface MailAccount {
  readonly host: string;
  readonly port: number;
  /** The line `From` of the mail. */
  readonly from: string;
  /** Where the server reports what it could not deliver. It stands in no line of the mail. */
  readonly returnTo: string;
  readonly login?: { readonly user: string; readonly password: { reveal(): string } };
}

export interface Letter extends Words {
  readonly to: string;
  readonly name: string;
}

// The addresses were tested before (RFC 45, rule 6). This is a second lock: the library has more than once read an odd text
// as an address at another domain, and a link in a mail lets somebody in.
const oneAddress = /^[\w.'+-]+@[A-Za-z\d.-]+$/u;

const thisComputer = ["localhost", "127.0.0.1", "::1"];

/** Never rejects. When `signal` aborts, the connection is closed at once. */
export async function deliver(account: MailAccount, letter: Letter, signal: AbortSignal): Promise<Sent> {
  if (![letter.to, account.from, account.returnTo].every((address) => oneAddress.test(address))) {
    return { ok: false, reason: "refused" };
  }
  try {
    await createTransport(wayTo(account)).sendMail({
      from: { name: letter.name, address: account.from },
      // Always one address as an object, never as text: the library would read text as a list, and has read it wrongly.
      to: one(letter.to),
      envelope: { from: one(account.returnTo), to: [one(letter.to)] },
      dsn: { notify: "never", return: "headers" },
      headers: { "Auto-Submitted": "auto-generated" },
      xMailer: false,
      subject: letter.subject,
      text: letter.text,
      signal,
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: reasonOf(error) };
  }
}

const one = (address: string) => ({ name: "", address });

function wayTo({ host, port, login }: MailAccount) {
  const secure = port === 465;
  const encrypted = secure || !thisComputer.includes(host);
  return {
    // The library would ask a DNS server for `localhost`, and that could name another computer.
    host: host === "localhost" ? "127.0.0.1" : host,
    ...(host === "localhost" && { servername: host }),
    port,
    secure,
    requireTLS: encrypted && !secure,
    ignoreTLS: !encrypted,
    // Said here, because NODE_TLS_REJECT_UNAUTHORIZED=0 would otherwise switch the test of the certificate off.
    tls: { rejectUnauthorized: true, minVersion: "TLSv1.2" as const },
    ...(login && { auth: { user: login.user, pass: login.password.reveal() } }),
    // Without this, a server that offers no login would get the mail without one.
    forceAuth: login !== undefined,
    disableFileAccess: true,
    disableUrlAccess: true,
    socketCloseTimeout: 0,
  };
}
