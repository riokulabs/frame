// The guard: each call of an app to another server goes through it (RFC 48 rules 18 to 36).
import { lookup as askSystem, type LookupAddress } from "node:dns";
import { validateHeaderValue } from "node:http";
import { isIP } from "node:net";
import {
  type CallAnswer,
  type CallCode,
  CallError,
  type CallReason,
  type CallRequest,
  type Secret,
  type ServerDescription,
} from "@unpublished/contracts";
import { connect, hostOf, portOf } from "./connect.ts";
import { Failed } from "./failed.ts";
import { isInside } from "./inside.ts";
import { exchange } from "./read-answer.ts";
import { nodeTakes, type ReadRequest, readRequest } from "./request.ts";
import { pathBehind, readAddress } from "./request-url.ts";

export interface KnownServer extends ServerDescription {
  readonly name: string;
  /** The key of the plugin, or `app`. */
  readonly owner: string;
  readonly value?: { readonly address: string; readonly secret?: Secret; readonly from: "operator" | "workspace" };
}

/** What the log gets of a call. Never the path, a header or the address. */
export interface CallReport {
  readonly server: string;
  /** If the server is that of a plugin. */
  readonly plugin?: string;
  readonly ms: number;
  /** Of the answer, if there is one. */
  readonly status?: number;
  /** Otherwise: why not. For a refusal, its code. */
  readonly reason?: CallReason | CallCode;
}

export interface SendOptions {
  readonly isAllowed: (name: "allowInside" | "allowUnencrypted", entry: string) => boolean;
  readonly report: (entry: CallReport) => void;
  /** For tests. */
  readonly lookup?: typeof askSystem;
}

/**
 * `signal` breaks the call off. Throws a `TypeError` for a mistake in the request, before all else, and otherwise a
 * `CallError`.
 */
export type Send = (server: KnownServer, request: CallRequest, signal: AbortSignal) => Promise<CallAnswer>;

const usualSeconds = 10;

export function makeSend({ isAllowed, report, lookup = askSystem }: SendOptions): Send {
  return async (server, request, signal) => {
    const read = readRequest(request, server.secret?.header);
    const begin = performance.now();
    const tell = (end: Pick<CallReport, "status" | "reason">) =>
      report({
        server: server.name,
        ...(server.owner !== "app" && { plugin: server.owner }),
        ...{ ms: Math.round(performance.now() - begin), ...end },
      });
    try {
      const call = prepare(server, read, isAllowed);
      const answer = await within(server.seconds ?? usualSeconds, signal, async (ended) => {
        const addresses = await addressesOf(call.url, lookup, call.mayGoInside);
        return exchange(await connect(call.url, addresses, ended), call.outgoing, server.name);
      });
      tell({ status: answer.status });
      return answer;
    } catch (error) {
      const failure = asCallError(error, server.name);
      tell({ reason: failure.reason ?? failure.code });
      throw failure;
    }
  };
}

class Refused extends Error {
  readonly code: "settings.not_set_up" | "address.not_allowed";

  constructor(code: Refused["code"]) {
    super(code);
    this.code = code;
  }
}

function asCallError(error: unknown, server: string): CallError {
  if (error instanceof Refused) {
    return new CallError(error.code, server);
  }
  if (error instanceof Failed) {
    return new CallError("call.failed", server, error.reason);
  }
  throw error;
}

/** Everything that is decided without a connection, in the order of rule 35. */
function prepare({ value, secret }: KnownServer, read: ReadRequest, isAllowed: SendOptions["isAllowed"]) {
  const url = value && readAddress(value.address);
  const secretHeader = secret && headerOf(secret, value?.secret?.reveal());
  if (url === undefined || (secret !== undefined && secretHeader === undefined)) {
    throw new Refused("settings.not_set_up");
  }
  // A workspace never gets a way inside, or one that is not encrypted (rule 21).
  const isGranted = (name: "allowInside" | "allowUnencrypted") =>
    value?.from === "operator" && isAllowed(name, `${url.hostname}:${portOf(url)}`);
  const path = pathBehind(url, read);
  if (path === undefined || (url.protocol === "http:" && !isGranted("allowUnencrypted"))) {
    throw new Refused("address.not_allowed");
  }
  const { method, body } = read;
  const needsLength = body !== undefined || ["POST", "PUT", "PATCH"].includes(method);
  const headers = {
    ...{ host: url.host, connection: "close", "accept-encoding": "gzip" },
    ...(needsLength && { "content-length": String(body?.length ?? 0) }),
    ...read.headers,
    ...secretHeader,
  };
  return {
    url,
    mayGoInside: () => isGranted("allowInside"),
    outgoing: { method, path: path + read.search, headers, body },
  };
}

function headerOf({ header, before = "" }: { header: string; before?: string }, secret: string | undefined) {
  const text = before + secret;
  return secret && nodeTakes(() => validateHeaderValue(header, text)) ? { [header.toLowerCase()]: text } : undefined;
}

/** All of them are checked, and nobody asks for the name again (rule 18). */
async function addressesOf(url: URL, lookup: typeof askSystem, mayGoInside: () => boolean): Promise<LookupAddress[]> {
  const host = hostOf(url);
  // Node.js asks nobody for a number, so it would not come to a check in `lookup`.
  const family = isIP(host);
  const addresses =
    family !== 0
      ? [{ address: host, family }]
      : await new Promise<LookupAddress[]>((resolve, reject) => {
          lookup(host, { all: true }, (error, found) =>
            error || found.length === 0 ? reject(new Failed("unreachable")) : resolve(found),
          );
        });
  if (addresses.some(({ address }) => isInside(address)) && !mayGoInside()) {
    throw new Refused("address.not_allowed");
  }
  return addresses;
}

/** `work` gets a signal that comes at the end in any case, so that no connection stays open. */
async function within<T>(seconds: number, signal: AbortSignal, work: (ended: AbortSignal) => Promise<T>): Promise<T> {
  const ending = new AbortController();
  const stopped = Promise.withResolvers<never>();
  const breakOff = () => stopped.reject(new Failed("broken_off"));
  const timer = setTimeout(() => stopped.reject(new Failed("too_slow")), seconds * 1000);
  signal.addEventListener("abort", breakOff, { once: true });
  try {
    if (signal.aborted) {
      throw new Failed("broken_off");
    }
    return await Promise.race([stopped.promise, work(ending.signal)]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", breakOff);
    ending.abort();
  }
}
