// Stands between the servers of a trial and their database, and cuts a connection when the trial says so. Each line that it hears is an
// order, and each line that it says is a cut, or that the database is gone.
import { type AddressInfo, connect, createServer, type Socket } from "node:net";
import { createInterface } from "node:readline";
import type { Engine } from "./database.ts";
import { watchSaving } from "./saving.ts";

/** The next connection that asks something, the next one that saves, or one that nobody uses at the moment. */
export type CutOrder = "asking" | "saving" | "idle";
/** `unheard`: the database never heard that it should save. `unanswered`: it has saved, and only the server does not know it. */
export type CutMoment = "asking" | "idle" | "unheard" | "unanswered";
export interface Cut {
  readonly at: number;
  /** The address of the server that lost its connection. */
  readonly server: string;
  readonly moment: CutMoment;
}
export type LineSaid =
  | { readonly said: "ready" }
  | ({ readonly said: "cut" } & Cut)
  /** The database has closed a connection that nobody had cut. */
  | { readonly said: "lost"; readonly at: number };
export interface LineOptions {
  readonly engine: Engine;
  readonly host: string;
  readonly port: number;
  readonly listen?: number;
  readonly say: (what: LineSaid) => void;
}
export interface OpenLine {
  readonly port: number;
  order(what: CutOrder): void;
  close(): void;
}

class Cutter {
  readonly #options: LineOptions;
  readonly #open = new Map<Socket, { isAsking: boolean }>();
  readonly #orders = { asking: 0, saving: 0 };
  #savings = 0;

  constructor(options: LineOptions) {
    this.#options = options;
  }

  order(what: CutOrder): void {
    if (what !== "idle") {
      this.#orders[what] += 1;
      return;
    }
    const [idle] = [...this.#open].find(([, { isAsking }]) => !isAsking) ?? [];
    if (idle === undefined) {
      this.#orders.asking += 1;
    } else {
      this.#cut(idle, "idle");
    }
  }

  #cut(client: Socket, moment: CutMoment): void {
    const server = (client.remoteAddress ?? "").replace(/^::ffff:/u, "");
    this.#options.say({ said: "cut", at: Date.now(), server, moment });
    this.#open.delete(client);
    client.destroy();
  }

  /** What to do with a question: every second order to cut one that saves lets the database save first. */
  #meets(isSaving: boolean): CutMoment | undefined {
    if (isSaving && this.#orders.saving > 0) {
      this.#orders.saving -= 1;
      this.#savings += 1;
      return this.#savings % 2 === 1 ? "unanswered" : "unheard";
    }
    if (!isSaving && this.#orders.asking > 0) {
      this.#orders.asking -= 1;
      return "asking";
    }
    return undefined;
  }

  take(client: Socket): void {
    const { engine, host, port, say } = this.#options;
    const database = connect(port, host);
    const watch = watchSaving(engine);
    const state = { isAsking: false };
    this.#open.set(client, state);
    let isLetThrough = false;
    client.on("data", (data: Buffer) => {
      const isSaving = watch.asks(data);
      state.isAsking = true;
      const moment = this.#meets(isSaving);
      if (moment === "unheard") {
        this.#cut(client, moment);
        return;
      }
      isLetThrough ||= moment === "unanswered";
      database.write(data);
      if (moment === "asking") {
        this.#cut(client, moment);
      }
    });
    database.on("data", (data: Buffer) => {
      const hasSaved = watch.hasSaved(data);
      state.isAsking = false;
      if (isLetThrough && hasSaved) {
        isLetThrough = false;
        this.#cut(client, "unanswered");
      } else {
        client.write(data);
      }
    });
    client.on("error", () => {});
    client.on("close", () => {
      this.#open.delete(client);
      database.destroy();
    });
    database.on("error", () => {});
    database.on("close", () => {
      if (this.#open.delete(client)) {
        say({ said: "lost", at: Date.now() });
        client.destroy();
      }
    });
  }

  close(): void {
    for (const client of this.#open.keys()) {
      client.destroy();
    }
  }
}

export async function openLine(options: LineOptions): Promise<OpenLine> {
  const cutter = new Cutter(options);
  const server = createServer({ noDelay: true }, (client) => cutter.take(client));
  await new Promise<void>((resolve) => server.listen(options.listen ?? 0, resolve));
  return {
    port: (server.address() as AddressInfo).port,
    order: (what) => cutter.order(what),
    close() {
      server.close();
      cutter.close();
    },
  };
}

if (import.meta.main) {
  const [, , engine, host = "", port] = process.argv;
  const say = (what: LineSaid) => process.stdout.write(`${JSON.stringify(what)}\n`);
  const line = await openLine({ engine: engine as Engine, host, port: Number(port), listen: Number(port), say });
  say({ said: "ready" });
  createInterface({ input: process.stdin }).on("line", (order) => line.order(order as CutOrder));
}
