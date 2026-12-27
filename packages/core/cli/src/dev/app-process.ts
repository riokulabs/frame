// One app that `dev` has started, from its process until nothing of it is left.
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import type { WindowEvent } from "@unpublished/contracts";
import { inWords } from "@unpublished/kernel";
import type { Follows } from "@unpublished/runtime";
import { endedBy, type Said, Shower, spawnApp, type Terminal } from "../window/window.ts";

const module = fileURLToPath(new URL("./dev-in-child.js", import.meta.url));

/** Milliseconds. An app that has not closed its port by then hangs. */
const longestClosing = 3_000;
/** The same for the port of the debugger. An app that stands still at a breakpoint does not answer. */
const longestDebuggerClosing = 500;

/** How far it got: only the port is missing, a plugin could not start beside the old app, or it has ended. */
export type Readiness = "ready" | "needs place" | "ended";

/** In milliseconds, from the moment that the app is asked to stop. */
export interface StopTimes {
  /** Until what still runs is broken off. */
  readonly hurry?: number;
  /** Until the process is killed. */
  readonly kill: number;
}

export interface AppProcessOptions {
  readonly folder: string;
  readonly link: Follows["link"];
  /** Another one still answers. */
  readonly isBesideAnother: boolean;
  readonly terminal: Terminal;
  /** For what only this app says. Nothing: nobody has to see it. */
  readonly say: (event: WindowEvent) => Said | undefined;
  /** The app waits for its database. It goes on by itself. */
  readonly onWait: () => void;
}

export class AppProcess {
  readonly #child: ReturnType<typeof spawnApp>;
  readonly #ready = Promise.withResolvers<Readiness>();
  readonly #closed = Promise.withResolvers<void>();
  readonly #debuggerClosed = Promise.withResolvers<void>();
  readonly #running = Promise.withResolvers<boolean>();
  readonly #timers: NodeJS.Timeout[] = [];
  #isAsked = false;
  /** Fulfilled when the process has ended, and all that it had to say is shown. Gives its exit code. */
  readonly ended: Promise<number>;

  constructor({ folder, link, isBesideAnother, terminal, say, onWait }: AppProcessOptions) {
    this.#child = spawnApp(module, folder);
    const own: Readonly<Record<string, () => void>> = {
      "dev.ready": () => this.#ready.resolve("ready"),
      "dev.needs_place": () => this.#ready.resolve("needs place"),
      "dev.closed": () => this.#closed.resolve(),
      "dev.debugger_closed": () => this.#debuggerClosed.resolve(),
      "dev.waits": onWait,
      "app.running": () => this.#running.resolve(true),
    };
    const shower = new Shower(
      this.#child.stdio,
      (event) => {
        if (Object.hasOwn(own, event.event)) {
          own[event.event]?.();
        }
        return event.event.startsWith("dev.") ? undefined : say(event);
      },
      terminal,
    );
    this.ended = this.#end(shower, terminal);
    this.#pipe.on("error", () => {}); // It has ended.
    this.#tell({ link, isBesideAnother });
  }

  get ready(): Promise<Readiness> {
    return this.#ready.promise;
  }

  /** From now on it answers. Gives whether it runs. */
  listen(): Promise<boolean> {
    this.#tell({ mayListen: true });
    return this.#running.promise;
  }

  /** From now on it takes jobs. */
  work(): void {
    this.#tell({ mayWork: true });
  }

  /** So that the next app can have the port of the debugger from its first line on. */
  async closeDebugger(): Promise<void> {
    this.#tell({ debugger: "close" });
    await Promise.race([
      this.#debuggerClosed.promise,
      this.ended,
      pause(longestDebuggerClosing, undefined, { ref: false }),
    ]);
  }

  /** The next app has ended in vain, so this one is the one to look into again. */
  openDebugger(): void {
    this.#tell({ debugger: "open" });
  }

  /** Stops it. Fulfilled once its port is free, although it still answers what has begun. */
  async giveWay(times: StopTimes): Promise<void> {
    this.stop(times);
    const isFree = await Promise.race([
      Promise.race([this.#closed.promise, this.ended]).then(() => true),
      pause(longestClosing, false, { ref: false }),
    ]);
    if (!isFree) {
      this.#child.kill("SIGKILL");
      await this.ended;
    }
  }

  /** The first call begins, and each further one can only make it faster. */
  stop({ hurry, kill }: StopTimes): Promise<number> {
    this.#isAsked = true;
    this.#child.kill("SIGTERM");
    if (hurry !== undefined) {
      this.#timers.push(setTimeout(() => this.#child.kill("SIGTERM"), hurry));
    }
    this.#timers.push(setTimeout(() => this.#child.kill("SIGKILL"), kill));
    return this.ended;
  }

  get #pipe() {
    return this.#child.stdio[3] as import("node:net").Socket;
  }

  #tell(what: object): void {
    this.#pipe.write(`${JSON.stringify(what)}\n`);
  }

  async #end(shower: Shower, terminal: Terminal): Promise<number> {
    const { code, signal } = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
      this.#child
        .on("error", () => resolve({ code: 1, signal: null }))
        .on("exit", (code, signal) => resolve({ code, signal }));
    });
    this.#timers.forEach(clearTimeout);
    await shower.end();
    if (signal !== null && !this.#isAsked) {
      await terminal.write(2, inWords(endedBy(signal)));
    }
    this.#ready.resolve("ended");
    this.#running.resolve(false);
    return code ?? (this.#isAsked ? 0 : 1);
  }
}
