// Chooses the server for each request, as a program in front of an app does: by turns, and only those that say that they are ready.
import { request } from "node:http";
import { setTimeout as pause } from "node:timers/promises";

const askEveryMs = 2000;
const longestAnswerMs = 1000;

interface Known {
  readonly address: string;
  isReady: boolean;
}

export class Distributor {
  readonly #servers = new Map<string, Known>();
  readonly #port: number;
  readonly #onReady: (server: string) => void;
  #turn = 0;

  /** `onReady` hears of each server once at each address. */
  constructor(port: number, onReady: (server: string) => void) {
    this.#port = port;
    this.#onReady = onReady;
  }

  /** From now on this server is at this address. */
  move(server: string, address: string): void {
    const known: Known = { address, isReady: false };
    this.#servers.set(server, known);
    void this.#watch(server, known);
  }

  async #watch(server: string, known: Known): Promise<void> {
    let wasReady = false;
    while (this.#servers.get(server) === known) {
      known.isReady = await isReady(known.address, this.#port);
      if (known.isReady && !wasReady) {
        wasReady = true;
        this.#onReady(server);
      }
      // One that starts is asked more often, so that nobody waits for it longer than needed.
      await pause(wasReady ? askEveryMs : 200);
    }
  }

  async choose(): Promise<string> {
    for (;;) {
      const ready = [...this.#servers].filter(([, { isReady }]) => isReady);
      this.#turn += 1;
      const chosen = ready[this.#turn % ready.length];
      if (chosen !== undefined) {
        return chosen[0];
      }
      await pause(50);
    }
  }

  addressOf(server: string): string {
    return this.#servers.get(server)?.address ?? "";
  }
}

const isReady = (host: string, port: number) =>
  new Promise<boolean>((resolve) => {
    const asking = request({ host, port, path: "/.ready", agent: false, timeout: longestAnswerMs }, (answer) => {
      answer.resume();
      resolve(answer.statusCode === 200);
    });
    asking
      .on("timeout", () => asking.destroy())
      .on("error", () => resolve(false))
      .end();
  });
