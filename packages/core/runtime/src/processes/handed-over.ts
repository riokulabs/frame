// Node.js hands each new connection to one of the other processes, and closes its own copy once that one has answered. If that
// one dies before, the answer never comes. Then the connection stays open, and whoever sent the request waits until they give
// up. So this closes it. It rests on messages inside Node.js: under another name, nothing breaks, and they wait again.
import type { Worker } from "node:cluster";

interface Connection {
  close(): void;
}

/** What a process answered right before its end can arrive after it, such as that another one has to take a connection. */
const lastAnswersMs = 100;

const has = <Name extends string>(message: unknown, name: Name): message is Readonly<Record<Name, unknown>> =>
  typeof message === "object" && message !== null && name in message;

/** When this process ends, closes each connection to which it has not answered. Call it before it gets its first one. */
export function closingWhatIsLeft(worker: Worker): Worker {
  const { process: child } = worker;
  /** By the number of the message. */
  const unanswered = new Map<unknown, Connection>();
  const send = child.send as (...given: unknown[]) => boolean;
  child.send = (message: unknown, ...rest: unknown[]) => {
    const [connection] = rest;
    if (has(message, "act") && message.act === "newconn" && has(message, "seq") && connection) {
      unanswered.set(message.seq, connection as Connection);
    }
    return send.call(child, message, ...rest);
  };
  // It has taken the connection, or refused it because it stops. Then Node.js gives it to another one, or keeps it until one
  // is free. In both cases it is not this one's any more.
  child.on("internalMessage", (message: unknown) => {
    if (has(message, "ack")) {
      unanswered.delete(message.ack);
    }
  });
  // Not at "disconnect": Node.js holds that back while a connection is on its way, so here it would never come.
  child.once("exit", () => {
    setTimeout(() => {
      for (const connection of unanswered.values()) {
        connection.close(); // Nobody else gets it: this process may have begun the request.
      }
    }, lastAnswersMs).unref();
  });
  return worker;
}
