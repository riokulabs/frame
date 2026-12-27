// A server in development with accounts that a test makes up, and somebody who opened its link.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import type { AccountMail, Accounts } from "../../../src/accounts/accounts.ts";
import type { ServerOptions } from "../../../src/server/server.ts";
import { type Heard, running } from "../../support/app.ts";

export const link = "q7Jm-a-link";
export const password = "correct horse battery";
export const secret = "a-new-secret-of-a-sign-in";
export const known = "the-value-of-a-known-browser";
/** From where the requests of a test come, without a cookie of a known browser. */
export const home = { sender: "127.0.0.1" };
export const older = "the-older-secret";
export const forAll = { "x-content-type-options": "nosniff", "cache-control": "no-store" };
export const ready: Heard = {
  ...{ status: 200, headers: { ...forAll, "content-type": "text/plain; charset=utf-8" }, body: "ready" },
};
/** For each address, a body that it takes. */
export const bodies = {
  "sign-up": { address: "Ana@example.com" },
  "new-password": { address: "Ana@example.com" },
  link: { link },
  finish: { link, password },
  "sign-in": { address: "Ana@example.com", password },
  "sign-out": undefined,
} as const;
export type Address = keyof typeof bodies;
export const addresses = Object.keys(bodies) as Address[];
/** What the database throws when it is away. The text would be a leak. */
export const away = Object.assign(new Error("ana@example.com"), { code: "workspace.unavailable" });

export interface Sent {
  readonly method?: string;
  /** In place of what `bodies` has. */
  readonly body?: unknown;
  readonly type?: string;
  readonly headers?: readonly string[];
  /** Beside the cookie of the link. */
  readonly cookies?: readonly string[];
  readonly isStranger?: boolean;
}

export async function signingIn(
  t: TestContext,
  {
    accounts = {},
    sendMail,
    ...options
  }: Partial<ServerOptions<string>> & {
    readonly accounts?: Partial<Accounts>;
    readonly sendMail?: (mail: AccountMail) => Promise<void>;
  } = {},
  core: object = {},
) {
  const calls: unknown[][] = [];
  const mails: AccountMail[] = [];
  const noted = <Given extends unknown[], Result>(name: string, work: (...given: Given) => Result) => {
    return (...given: Given) => {
      calls.push([name, ...given]);
      return work(...given);
    };
  };
  const all: Accounts = {
    askToSignUp: async (address) => ({ ok: true, mail: { mail: "sign-up", to: address.toLowerCase(), link } }),
    askForNewPassword: async (address) => ({
      ...{ ok: true, mail: { mail: "new-password", to: address.toLowerCase(), link } },
    }),
    lookAt: async () => ({ ok: true, for: "sign-up", address: "ana@example.com" }),
    finish: async () => ({ ok: true, user: "user-ana", secret, known }),
    signIn: async () => ({ ok: true, user: "user-ana", secret, known }),
    signOut: async () => {},
    whoAsks: async (given) => (given === secret ? { user: "ana", proven: true } : undefined),
    ...accounts,
  };
  const app = await running(
    t,
    {
      inDevelopment: true,
      signingIn: {
        accounts: {
          askToSignUp: noted("askToSignUp", all.askToSignUp),
          askForNewPassword: noted("askForNewPassword", all.askForNewPassword),
          lookAt: noted("lookAt", all.lookAt),
          finish: noted("finish", all.finish),
          signIn: noted("signIn", all.signIn),
          signOut: noted("signOut", all.signOut),
          whoAsks: noted("whoAsks", all.whoAsks),
        },
        sendMail: sendMail ?? (async (mail) => void mails.push(mail)),
        seenMember: async () => undefined,
      },
      ...options,
    },
    { signUp: true, ...core },
  );
  const opened = /\/\.try\/[\w-]+$/m.exec(app.server.window ?? "")?.[0];
  const visitor = opened && (await app.ask(`GET ${opened}`)).headers["set-cookie"]?.split(";")[0];
  const cookie = `sign-in-${app.port}`;

  /** Without a header of a browser, as `curl` sends it. */
  const send = (path: string, { method = "POST", body, type = "application/json", ...sent }: Sent = {}) => {
    const cookies = [...(sent.isStranger || visitor === undefined ? [] : [visitor]), ...(sent.cookies ?? [])];
    const text = body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body);
    const headers = [
      ...(cookies.length === 0 ? [] : [`Cookie: ${cookies.join("; ")}`]),
      ...(text === "" ? [] : [`Content-Type: ${type}`, `Content-Length: ${Buffer.byteLength(text)}`]),
      ...(sent.headers ?? []),
    ];
    return app.ask(`${method} ${path}`, headers, undefined, text);
  };
  const post = (address: Address, sent: Sent = {}) => send(`/.auth/${address}`, { body: bodies[address], ...sent });
  return { ...app, calls, mails, cookie, send, post };
}

export const codeOf = ({ body }: Heard): string => JSON.parse(body).code ?? assert.fail(body);
