// Closes the ways to the network in this process, except to the database server (RFC 33 rules 17, 18 and 20).
import dgram from "node:dgram";
import dns from "node:dns";
import { isIP, Socket } from "node:net";
import type { DatabaseOptions } from "@unpublished/database";

/** A try to reach something outside. It never says what. */
export interface OutsideCall {
  readonly what: "connection" | "datagram" | "name" | "program" | "worker";
  /** The lines of the stack, without a message. */
  readonly place: string;
}

type Hear = (call: OutsideCall) => void;
let hear: Hear = () => {};
/** Replaces who heard before. Also what a plugin catches is heard. */
export function hearOutsideCalls(by: Hear): void {
  hear = by;
}

/** Those of `fetch` alone are more than 20, and the one of the plugin comes after them. */
const enoughLines = 60;

/** Where the code stands that called `below`. */
export function placeOf(below: (...given: never[]) => unknown): string {
  const { stackTraceLimit } = Error;
  Error.stackTraceLimit = enoughLines;
  const at: { stack?: string } = {};
  Error.captureStackTrace(at, below);
  Error.stackTraceLimit = stackTraceLimit;
  return (at.stack ?? "").split("\n").slice(1).join("\n");
}

const tried = { connection: "open a connection", datagram: "send a datagram", name: "look up a name" };

function refusal(what: keyof typeof tried, below: Parameters<typeof placeOf>[0]): Error {
  const place = placeOf(below);
  hear({ what, place });
  const error = new Error(
    `A test reaches nothing but its database, and this tried to ${tried[what]}. ` +
      "Put a plugin in its place that gives the answer without a network.",
  );
  return Object.assign(error, { code: "test.outside_call", stack: `Error: ${error.message}\n${place}` });
}

type Work = (this: unknown, ...given: unknown[]) => unknown;
/** Puts another function in the place of one of Node.js, with all that hangs on it. */
function replace(holder: object, name: string, by: (first: Work) => Work): void {
  const first: unknown = Reflect.get(holder, name);
  if (typeof first === "function") {
    const work = by(first as Work);
    Reflect.set(holder, name, Object.defineProperties(work, Object.getOwnPropertyDescriptors(first)));
  }
}

const opened = new Set<string>();
const names = new Set<string>();
const keyOf = (host: unknown, port: unknown) => JSON.stringify([String(host).toLowerCase(), Number(port)]);

/** `connect` gets a path, a port and a host, an object, or a list with this object from `net.connect`. */
function isOpen([first, second]: readonly unknown[]): boolean {
  const given: unknown = Array.isArray(first) ? first[0] : first;
  if (typeof given !== "object" || given === null) {
    return opened.has(keyOf(second, given));
  }
  const { path, host, port }: { path?: unknown; host?: unknown; port?: unknown } = given;
  return (path === undefined || path === null) && opened.has(keyOf(host, port));
}

function closeConnections(): void {
  replace(
    Socket.prototype,
    "connect",
    (first) =>
      function connect(this: unknown, ...given) {
        // As a server that is not there: the error comes as an event.
        return isOpen(given) ? first.apply(this, given) : (this as Socket).destroy(refusal("connection", connect));
      },
  );
}

/** The last of what was given, if it is a function. */
const waiting = (given: readonly unknown[]) => {
  const last = given.at(-1);
  return typeof last === "function" ? (last as Work) : undefined;
};

function closeDatagrams(): void {
  for (const name of ["send", "sendto", "connect"]) {
    replace(
      dgram.Socket.prototype,
      name,
      () =>
        function send(this: unknown, ...given) {
          const [error, done] = [refusal("datagram", send), waiting(given)];
          process.nextTick(() => (done ? done(error) : (this as dgram.Socket).emit("error", error)));
        },
    );
  }
  replace(
    dgram.Socket.prototype,
    "connectSync",
    () =>
      function connectSync() {
        throw refusal("datagram", connectSync);
      },
  );
}

/** An address in digits asks nobody, and nor does an empty name. */
const isKnown = (name: unknown) => !name || isIP(String(name)) !== 0 || names.has(String(name).toLowerCase());

function closeNames(): void {
  const { promises } = dns;
  const holders = [dns, dns.Resolver.prototype, promises, promises.Resolver.prototype];
  for (const holder of holders) {
    const isLater = holder === promises || holder === promises.Resolver.prototype;
    const isClosed = (name: string) => /^(?:lookup|resolve|reverse)/.test(name);
    for (const name of Object.getOwnPropertyNames(holder).filter(isClosed)) {
      replace(
        holder,
        name,
        (first) =>
          function ask(this: unknown, ...given) {
            if (name === "lookup" && isKnown(given[0])) {
              return first.apply(this, given);
            }
            const error = refusal("name", ask);
            if (isLater) {
              return Promise.reject(error);
            }
            const done = waiting(given);
            if (done === undefined) {
              throw error;
            }
            return process.nextTick(done, error);
          },
      );
    }
  }
}

let isClosed = false;

type Setup = Pick<DatabaseOptions, "engine" | "host" | "port">;
const usualPorts = { postgres: 5432, mariadb: 3306 };

/**
 * Leaves this address open, beside those of earlier calls. It stops mistakes, and not whoever wants to get out.
 *
 * Not closed: a function of `node:dns` that is imported by its name (`lookup`, `lookupService`, `reverse` and each
 * `resolve`), also when the import comes after this call, because Node.js gives it the function from before. With
 * `node:dns/promises` that is so if anybody imported it before this call. A connection to what was found is refused all
 * the same, but the name itself can carry data to a name server.
 */
export function closeNetwork({ engine, host, port = usualPorts[engine] }: Setup): void {
  opened.add(keyOf(host, port));
  names.add(host.toLowerCase());
  if (!isClosed) {
    isClosed = true;
    closeConnections();
    closeDatagrams();
    closeNames();
  }
}
