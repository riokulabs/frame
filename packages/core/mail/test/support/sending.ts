// An account for the server of a test, and names that lead to this computer without a DNS server.
import dns from "node:dns";
import net from "node:net";
import type { TestContext } from "node:test";
import tls from "node:tls";
import type { MailAccount } from "../../src/deliver.ts";
import { type Mail, openMailWithin } from "../../src/open-mail.ts";

export const marked = { to: "marked-ana@example.com", link: "marked-link-q7Jm", password: "marked-password" };
export const newPassword = { mail: "new-password", to: marked.to, link: marked.link } as const;

export function accountFor(host: string, port: number, login = true): MailAccount {
  return {
    ...{ host, port, from: "desk@example.com", returnTo: "undelivered@example.com" },
    ...(login && { login: { user: "desk", password: { reveal: () => marked.password } } }),
  };
}

/** What is still open at the end of the test is given up, so a failed test does not wait for it. */
export function mailTo(t: TestContext, account: MailAccount, patience = 5000, name = "Acme Helpdesk"): Mail {
  const show = () => {
    throw new Error("a mail was shown");
  };
  const mail = openMailWithin({ account, name, page: "https://desk.example.com/welcome#", show }, patience);
  t.after(() => mail.close(AbortSignal.abort()));
  return mail;
}

/** Every name leads to 127.0.0.1. `asked` gets each name that a DNS server would have been asked for. */
export function namesLeadHere(t: TestContext, asked: (name: string) => void = () => {}): void {
  const resolver = dns.Resolver.prototype as unknown as Record<"resolve4" | "resolve6", (...a: unknown[]) => void>;
  t.mock.method(resolver, "resolve4", (name: string, done: (e: null, a: string[]) => void) => {
    asked(name);
    done(null, ["127.0.0.1"]);
  });
  t.mock.method(resolver, "resolve6", (_: string, done: (e: null, a: string[]) => void) => done(null, []));
}

/** Port 465 needs rights that a test does not have, so a connection to it goes to `port`. */
export function port465LeadsTo(t: TestContext, port: number): void {
  for (const module of [net, tls] as unknown as { connect: (...a: unknown[]) => unknown }[]) {
    const { connect } = module;
    t.mock.method(module, "connect", (options: { port?: number }, ...rest: unknown[]) =>
      connect(options.port === 465 ? { ...options, port } : options, ...rest),
    );
  }
}

/** As in a process that was started with NODE_TLS_REJECT_UNAUTHORIZED=0. Node.js reads it for each connection. */
export function withoutCertificateTest(t: TestContext): void {
  const before = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
  t.after(() => {
    if (before === undefined) {
      delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    } else {
      process.env.NODE_TLS_REJECT_UNAUTHORIZED = before;
    }
  });
}
