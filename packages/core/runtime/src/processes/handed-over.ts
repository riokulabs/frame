// Node.js hands each new connection to one of the other processes, and closes its own copy once that one has answered. If that
// one dies before, the answer never comes. Then the connection stays open, and whoever sent the request waits until they give
// up. So this closes it. It rests on a message inside Node.js: under another name, nothing breaks, and they wait again.
import type { Worker } from "node:cluster";

interface Connection {
  close(): void;
}
interface HandOver {
  readonly act: "newconn";
  /** Of the port. Node.js hands a process one connection of each port at a time. */
  readonly key: string;
}

/** What a process answered right before its end can arrive after it, such as that another one has to take a connection. */
const lastAnswersMs = 100;

const isHandOver = (message: unknown): message is HandOver =>
  typeof message === "object" && message !== null && "act" in message && message.act === "newconn";

export class HandedOver {
  /** To which process each connection went last. If one refuses it, such as one that stops, another one gets it. */
  readonly #receivers = new Map<Connection, { readonly worker: Worker; readonly key: string }>();

  /** Call it before the process gets its first connection. */
  watch(worker: Worker): Worker {
    const { process: child } = worker;
    const send = child.send as (...given: unknown[]) => boolean;
    child.send = (message: unknown, ...rest: unknown[]) => {
      const [connection] = rest;
      if (isHandOver(message) && connection) {
        // It gets this one because it has answered to the one before.
        this.#take(worker, message.key);
        this.#receivers.set(connection as Connection, { worker, key: message.key });
      }
      return send.call(child, message, ...rest);
    };
    // Not at "disconnect": Node.js holds that back while a connection is on its way, so here it would never come.
    child.once("exit", () => {
      setTimeout(() => {
        for (const connection of this.#take(worker)) {
          connection.close(); // Nobody else gets it: this process may have begun the request.
        }
      }, lastAnswersMs).unref();
    });
    return worker;
  }

  /** What this process has not answered to, of one port or of all. Afterwards it counts as nobody's. */
  #take(worker: Worker, key?: string): readonly Connection[] {
    const found = [...this.#receivers]
      .filter(([, to]) => to.worker === worker && (key === undefined || to.key === key))
      .map(([connection]) => connection);
    for (const connection of found) {
      this.#receivers.delete(connection);
    }
    return found;
  }
}
