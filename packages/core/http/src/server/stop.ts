// How a server stops: it finishes what runs, and breaks off what takes too long (RFC 36 rules 37 to 40).
import type { Server } from "node:http";
import { type Socket, Server as TcpServer } from "node:net";
import type { RunningRequests } from "./running-requests.ts";

/** In milliseconds, from the moment that a stop is asked for. */
export interface StopLimits {
  /** Until no new connection is taken. */
  readonly closeDoor: number;
  /** Until what still runs is broken off. */
  readonly breakOff: number;
  /** The same, after an error that nobody caught. */
  readonly afterError: number;
  /** From the end of the last request until a connection is cut that the other side leaves open. */
  readonly lastBytes: number;
}
export const stopLimits: StopLimits = { closeDoor: 5_000, breakOff: 30_000, afterError: 3_000, lastBytes: 500 };

/** `failed`: after an error that nobody caught. `now`: what a second stop asks for. */
const hows = ["asked", "failed", "now"] as const;
export type How = (typeof hows)[number];

export interface StopOptions {
  readonly servers: readonly Server[];
  /** Those that are open now. */
  readonly sockets: ReadonlySet<Socket>;
  readonly requests: RunningRequests;
  /** Nothing outside sends requests to it, or it was not running yet. So nobody has to learn first that it stops. */
  readonly closesAtOnce: () => boolean;
  /** Called when nothing new is taken any more. */
  readonly onClosed: () => void;
  readonly limits: StopLimits;
}

/** Each call can only make it faster. All of them finish when nothing is open any more. */
export function makeStop({ servers, sockets, requests, closesAtOnce, onClosed, limits }: StopOptions) {
  const doorIsClosed = Promise.withResolvers<void>();
  const timers: NodeJS.Timeout[] = [];
  let told = -1;
  let over: Promise<void> | undefined;

  function closeDoor(): void {
    for (const server of servers) {
      // That of HTTP would also cut an answer that was given to the connection as a whole and is still on its way.
      TcpServer.prototype.close.call(server);
    }
    for (const socket of sockets) {
      if (!requests.isOn(socket)) {
        socket.destroySoon(); // One that still has the end of an answer sends that first.
      }
    }
    onClosed();
    doorIsClosed.resolve();
  }

  async function finish(): Promise<void> {
    await doorIsClosed.promise;
    await requests.none();
    timers.forEach(clearTimeout);
    const cut = setTimeout(() => {
      for (const socket of sockets) {
        socket.destroy();
      }
    }, limits.lastBytes);
    await Promise.all([...sockets].map((socket) => new Promise((resolve) => socket.once("close", resolve))));
    clearTimeout(cut);
    for (const server of servers) {
      server.close(); // Now nothing is open, and it only ends the timer that looks for late requests.
    }
  }

  const steps: Readonly<Record<How, () => void>> = {
    asked() {
      requests.stopping();
      if (closesAtOnce()) {
        closeDoor();
      } else {
        timers.push(setTimeout(closeDoor, limits.closeDoor));
      }
      timers.push(setTimeout(() => requests.breakOffAll(), limits.breakOff));
    },
    failed() {
      requests.stopping();
      closeDoor();
      timers.push(setTimeout(() => requests.breakOffAll(), limits.afterError));
    },
    now() {
      requests.stopping();
      closeDoor();
      requests.breakOffAll();
    },
  };

  return (how: How = "asked"): Promise<void> => {
    over ??= finish();
    if (hows.indexOf(how) > told) {
      told = hows.indexOf(how);
      steps[how]();
    }
    return over;
  };
}
