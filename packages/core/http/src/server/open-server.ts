// The server of an app: listens, checks each request, and hands on what passed (RFC 36 rules 1 to 6, 12 and 36).
import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { type OwnAnswer, problemOf } from "../answer/answer.ts";
import {
  type EdgeAddresses,
  makeFirstChecks,
  makeMeantWorkspace,
  type Passed,
  sitesOf,
  type WhoAsks,
  type WorkspaceMismatch,
  type WorkspaceWays,
} from "../checks/checks.ts";
import { makeIsStranger, makeLink, ownNames, withPort } from "../try-out/try-out.ts";
import { end, type ListenProblem, listen } from "./listen.ts";

/** For the log. `error` may hold anything, so only its code and its places may be shown. */
export type HttpReport =
  | WorkspaceMismatch
  /** Nobody caught it. Without `request`, it is the server's own, such as a connection that the system could not accept. */
  | { readonly event: "system.unexpected"; readonly request?: string; readonly error: unknown };

/** The settings under `core` that a server needs. */
export interface ServerSettings {
  readonly host: string;
  readonly port: number;
  readonly workspaces: "one" | "many";
  readonly allowOrigins: readonly string[];
  readonly publicUrl?: string;
  readonly workspaceHost?: string;
  readonly workspaceHeader: boolean;
}
export interface ServerOptions<Asker> extends Pick<WorkspaceWays<Asker>, "find" | "memberOf"> {
  readonly core: ServerSettings;
  readonly inDevelopment: boolean;
  readonly edges: readonly EdgeAddresses[];
  /** The names of the cookies that hold a sign-in. */
  readonly signInCookies: readonly string[];
  readonly whoAsks: WhoAsks<Asker>;
  /** Gets each request that passed all checks, with its number. */
  readonly answerOf: (passed: Passed<Asker>, number: string) => Promise<OwnAnswer>;
  readonly report: (entry: HttpReport) => void;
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
  const { core, inDevelopment, answerOf, report } = options;
  const link = inDevelopment ? makeLink(core.port, core.allowOrigins) : undefined;
  const check = makeFirstChecks({
    ...options,
    workspaces: core.workspaces,
    sites: sitesOf({
      ...core,
      signInCookies: options.signInCookies,
      ...(inDevelopment ? { inDevelopment: ownNames.map((name) => `http://${withPort(name, core.port)}`) } : {}),
    }),
    meantWorkspace: makeMeantWorkspace({ ...options, ...core }),
    ...(link && { tryOut: { link, visitorOf: makeIsStranger({ ...core, link }) } }),
  });
  let isReady = false;

  async function answerFor(incoming: IncomingMessage): Promise<OwnAnswer> {
    const number = randomBytes(16).toString("hex");
    try {
      const { method = "", url = "", rawHeaders } = incoming;
      const checked = await check({ method, url, rawHeaders }, { number, isReady });
      return checked.passed === undefined ? checked.answer : await answerOf(checked.passed, number);
    } catch (error) {
      report({ event: "system.unexpected", request: number, error });
      return problemOf({ code: "system.unexpected" }, { request: number });
    }
  }
  const listening = await listen({
    ...{ host: core.host, port: core.port, inDevelopment },
    answer: (incoming, response) => {
      answerFor(incoming)
        .then((answer) => send(response, answer))
        .catch(() => response.destroy()); // An answer that cannot be sent, or a report that throws.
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

function send(response: ServerResponse, { status, headers, body = "" }: OwnAnswer): void {
  // Node.js leaves the body out for HEAD and 204.
  const length = status === 204 ? {} : { "content-length": String(Buffer.byteLength(body)) };
  response.writeHead(status, { ...headers, ...length }).end(body);
}
