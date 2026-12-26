// Where the app listens, and what Node.js refuses of a request by itself (RFC 36 rules 1, 2, 4, 8 and 9; RFC 31 rule 11).
import { once } from "node:events";
import { createServer, type RequestListener, type Server } from "node:http";
import type { Socket } from "node:net";

/** In milliseconds, and in bytes. */
const defaults = {
  /** For the lines before the body. */
  headersTimeout: 10_000,
  /** How often late ones are looked for. */
  connectionsCheckingInterval: 1_000,
  /** For a connection between two requests. */
  keepAliveTimeout: 75_000,
  maxHeaderSize: 16_384,
};

/**
 * So many new connections can wait until the app takes them; the system may allow fewer. Node.js takes one in each turn of its
 * event loop, so with far too many requests they do wait. With its usual 511 places the system then dropped some of them, and
 * whoever asked got no answer at all.
 */
const mostWaiting = 4_096;

export interface ListenOptions {
  /** The settings `core.host` and `core.port`. */
  readonly host: string;
  readonly port: number;
  readonly inDevelopment: boolean;
  /** Also for a request that waits before it sends its body (`Expect: 100-continue`). Nobody has told it to go on then. */
  readonly answer: RequestListener;
  /** For each connection, before its first request. */
  readonly onConnection?: (socket: Socket) => void;
  /** What happens later, such as a connection that the system cannot accept. Without this, it would end the app. */
  readonly onError: (error: Error) => void;
  /** For tests. */
  readonly limits?: Partial<typeof defaults>;
}
export interface ListenProblem {
  readonly code: "server.cannot_listen";
  readonly message: string;
  /** The setting. */
  readonly where: readonly string[];
  readonly fix: string;
}
export type Listening =
  | { readonly ok: true /** One for each address. */; readonly servers: readonly Server[] }
  | { readonly ok: false; readonly problem: ListenProblem };

/** `localhost` can mean either of them. If another program had one, it would get what is meant for the app. */
const inDevelopmentBoth = ["127.0.0.1", "::1"];
/** What the system says if it has no such address, or does not know this kind of address. */
const notThere = ["EADDRNOTAVAIL", "EAFNOSUPPORT"];

const aboutPort: Readonly<Record<string, string>> = {
  EADDRINUSE: "stop the program that has the port, or choose another one in core.port.",
  EACCES: "choose a port from 1024 on in core.port, or allow the app to use this one.",
};

function problemOf(host: string, port: number, code: string): ListenProblem {
  const fix = aboutPort[code];
  return {
    code: "server.cannot_listen",
    message: `The app cannot listen at ${host}, port ${port}: ${code}.`,
    where: [fix === undefined ? "core.host" : "core.port"],
    fix: fix ?? "write an address of this computer in core.host.",
  };
}

/** Gives the code of the system if it cannot listen. */
async function begin(server: Server, host: string, port: number): Promise<string | undefined> {
  try {
    server.listen(port, host, mostWaiting);
    await once(server, "listening");
    return undefined;
  } catch (error) {
    return error instanceof Error && "code" in error ? String(error.code) : "unknown";
  }
}

/** Takes nothing new, closes every connection, and waits for that. */
async function end(server: Server): Promise<void> {
  const closed = once(server, "close");
  server.close();
  server.closeAllConnections();
  await closed;
}

/** Listens at each address, or at none. */
export async function listen({
  host,
  port,
  inDevelopment,
  answer,
  onError,
  onConnection = () => {},
  limits,
}: ListenOptions): Promise<Listening> {
  const servers: Server[] = [];
  for (const address of inDevelopment ? inDevelopmentBoth : [host]) {
    const server = createServer({ ...defaults, ...limits }, answer).on("checkContinue", answer);
    server.on("connection", onConnection);
    const code = await begin(server, address, port);
    if (code === undefined) {
      servers.push(server.on("error", onError));
    } else if (!(inDevelopment && address === "::1" && notThere.includes(code))) {
      await Promise.all(servers.map(end));
      return { ok: false, problem: problemOf(address, port, code) };
    }
  }
  return { ok: true, servers };
}
