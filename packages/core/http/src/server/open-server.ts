// The server of an app: listens, checks each request, and hands on what passed (RFC 36 rules 1 to 6, 12 and 36).
import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { type AccountMail, type Accounts, makeSigningIn } from "../accounts/accounts.ts";
import { problemOf, transmit } from "../answer/answer.ts";
import {
  type Checked,
  makeFirstChecks,
  makeMeantWorkspace,
  sitesOf,
  type WhoAsks,
  type WorkspaceMismatch,
  type WorkspaceWays,
} from "../checks/checks.ts";
import { makeIsStranger, makeLink, ownNames, startPage, withPort } from "../try-out/try-out.ts";
import { type Answered, type CallOptions, type Edge, type EdgeFault, makeCallEdge } from "./call-edge.ts";
import { end, type ListenProblem, listen } from "./listen.ts";

/** For the log. `error` may hold anything, so only its code and its places may be shown. */
export type HttpReport =
  | WorkspaceMismatch
  | Answered
  | EdgeFault
  /** Nobody caught it. Without `request`, it is the server's own, such as a connection that the system could not accept. */
  | { readonly event: "system.unexpected"; readonly request?: string; readonly error: unknown };

/** In milliseconds. */
const defaults = {
  /** For a body, from the moment that the edge asks for it. */
  body: 10_000,
  /** Until a connection is closed whose body was not read to the end. */
  closing: 2_000,
};

/** The settings under `core` that a server needs. */
export interface ServerSettings {
  readonly host: string;
  readonly port: number;
  readonly workspaces: "one" | "many";
  readonly allowOrigins: readonly string[];
  readonly publicUrl?: string;
  readonly workspaceHost?: string;
  readonly workspaceHeader: boolean;
  /** In bytes. */
  readonly bodyLimit: number;
  /** Whether anybody may sign up. Without it, nobody. */
  readonly signUp?: boolean;
}
export interface ServerOptions<Asker>
  extends Pick<WorkspaceWays<Asker>, "find" | "memberOf">,
    Pick<CallOptions<Asker>, "contextOf" | "signInCookies"> {
  readonly core: ServerSettings;
  readonly inDevelopment: boolean;
  readonly edges: readonly Edge[];
  readonly whoAsks: WhoAsks<Asker>;
  /** Counts in development alone (RFC 45 rule 1). Without it, nobody can sign in with a password. */
  readonly signingIn?: { readonly accounts: Accounts; readonly sendMail: (mail: AccountMail) => Promise<void> };
  readonly report: (entry: HttpReport) => void;
  /** For tests. */
  readonly limits?: Partial<typeof defaults>;
}
export interface HttpServer {
  /** In development: the text with the link. For the window of the developer, and for no log. */
  readonly window?: string;
  /** From now on, requests are answered. */
  running(): void;
  /** Takes nothing new, and closes every connection, also one with a request that still runs. */
  stop(): Promise<void>;
}
export type OpenedServer =
  { readonly ok: true; readonly server: HttpServer } | { readonly ok: false; readonly problem: ListenProblem };

export async function openServer<Asker>(options: ServerOptions<Asker>): Promise<OpenedServer> {
  const { core, inDevelopment, report } = options;
  const limits = { ...defaults, ...options.limits };
  const link = inDevelopment ? makeLink(core.port, core.allowOrigins) : undefined;
  const body = { bytes: core.bodyLimit, milliseconds: limits.body };
  const signingIn =
    inDevelopment && options.signingIn
      ? makeSigningIn({ ...options.signingIn, port: core.port, signUp: core.signUp ?? false, body, report })
      : undefined;
  const signInCookies = [...options.signInCookies, ...(signingIn ? [signingIn.cookie] : [])];
  const check = makeFirstChecks({
    ...options,
    signInCookies,
    ...(signingIn && { signInAddresses: signingIn.addresses, whoAsks: signingIn.whoAsks(options.whoAsks) }),
    workspaces: core.workspaces,
    sites: sitesOf({
      ...core,
      signInCookies,
      ...(inDevelopment ? { inDevelopment: ownNames.map((name) => `http://${withPort(name, core.port)}`) } : {}),
    }),
    meantWorkspace: makeMeantWorkspace({ ...options, ...core }),
    ...(link && {
      tryOut: {
        ...{ link, visitorOf: makeIsStranger({ ...core, link }) },
        startPage: startPage(signingIn !== undefined && core.signUp === true),
      },
    }),
  });
  let isReady = false;

  const callEdge = makeCallEdge<Asker>({ ...options, signInCookies, body });

  async function respond(incoming: IncomingMessage, response: ServerResponse): Promise<void> {
    const number = randomBytes(16).toString("hex");
    const gone = new AbortController();
    response.once("close", () => {
      if (!response.writableFinished) {
        gone.abort();
      }
    });
    const exchange = { incoming, response, signal: gone.signal, closing: limits.closing };
    const { method = "", url = "", rawHeaders } = incoming;
    const checked: Checked<Asker, Edge> = await check({ method, url, rawHeaders }, { number, isReady }).catch(
      (error: unknown) => {
        report({ event: "system.unexpected", request: number, error });
        return { answer: problemOf({ code: "system.unexpected" }, { request: number }) };
      },
    );
    if (checked.passed !== undefined) {
      await callEdge(checked.passed, exchange, number);
    } else if (checked.signingIn !== undefined) {
      await signingIn?.answer(checked.signingIn, exchange, number);
    } else {
      await transmit(exchange, checked.answer);
    }
  }
  const listening = await listen({
    ...{ host: core.host, port: core.port, inDevelopment },
    answer: (incoming, response) => {
      respond(incoming, response).catch(() => response.destroy()); // A report that throws.
    },
    onError: (error) => report({ event: "system.unexpected", error }),
  });
  if (!listening.ok) {
    return listening;
  }
  return {
    ok: true,
    server: {
      ...(link && { window: link.window() }),
      running() {
        isReady = true;
      },
      async stop() {
        await Promise.all(listening.servers.map(end));
      },
    },
  };
}
