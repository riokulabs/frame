// An app inside somebody else's program. It leaves the process alone: only `listen` handles signals, and nothing here ends
// the process.
import { resolve } from "node:path";
import type { AppListener, RequestFrom } from "@unpublished/http";
import { inWords, placeText } from "@unpublished/kernel";
import { openErrorText } from "../observe/observe.ts";
import { AppLife } from "./app-life.ts";
import { type LifeProblem, reportInWords } from "./report.ts";
import { type LogTarget, ProgramReporter } from "./reporter.ts";
import { listenForRequests } from "./shared-listener.ts";

export interface CreateAppOptions {
  /** The one with `app.config.json`. */
  readonly folder: string;
  /** Gets every entry of the log. Without it, only warnings and errors are written, to standard error. */
  readonly log?: LogTarget;
  /** Ends the start, also while the app waits for its database. Later it does nothing: use `close`. */
  readonly signal?: AbortSignal;
}

export interface App {
  /**
   * Answers a request of a server that is there already, in the same way as `listen` does. It never rejects: what goes wrong
   * is an answer too. `address` is that of the connection, for what is counted for each sender.
   */
  fetch(request: Request, from: RequestFrom): Promise<Response>;
  /**
   * Does the same for a server of `node:http`, and as a handler of Express. There, a request for an address that the app
   * does not have goes to the next handler. Put it before whatever reads the body, such as `express.json()`.
   */
  readonly listener: AppListener;
  /**
   * Answers requests at the host and the port of the settings. From then on, SIGTERM and SIGINT close the app. In
   * development, the link that lets a developer in is written to standard error.
   */
  listen(): Promise<void>;
  /**
   * Finishes the requests that run, stops the plugins and closes the database. Every call waits for the same end. It rejects
   * if something could not stop in order. Also then, nothing is open any more.
   *
   * An app whose release became too old for its database stops by itself, and `close` rejects with that problem. A program
   * that never calls it hears of it only in the log.
   */
  close(): Promise<void>;
}

/** What is wrong, where, and what to do about it. */
export interface AppErrorDetail {
  readonly code: string;
  readonly message: string;
  readonly where: readonly string[];
  readonly fix: string;
}
export type AppErrorCode =
  "app.not_started" | "app.not_stopped" | "app.closed" | "server.cannot_listen" | "server.already_listening";

export class AppError extends Error {
  override readonly name = "AppError";
  readonly code: AppErrorCode;
  /** All that is wrong, and not only the first of it. */
  readonly problems: readonly AppErrorDetail[];

  constructor(code: AppErrorCode, message: string, problems: readonly LifeProblem[] = []) {
    super([message, ...problems.map(inWords)].join("\n").trimEnd());
    this.code = code;
    this.problems = problems.map(({ code, message, where, fix }) => ({
      code,
      message,
      where: where.map(placeText),
      fix,
    }));
  }
}

const signals = ["SIGTERM", "SIGINT"] as const;

/** Only for `createApp`, and for the tests of this package. */
export class OpenedApp implements App {
  readonly #life: AppLife;
  #listening: Promise<void> | undefined;
  #closing: Promise<void> | undefined;
  #hadSignal = false;

  constructor(life: AppLife) {
    this.#life = life;
  }

  /** Bound to the app, because a program may hand it on alone. */
  readonly fetch = (request: Request, from: RequestFrom): Promise<Response> => this.#life.fetch(request, from);
  readonly listener: AppListener = (...given) => this.#life.answer(...given);

  async listen(): Promise<void> {
    if (this.#closing !== undefined) {
      throw new AppError("app.closed", "The app is closed. Make a new one with createApp.");
    }
    if (this.#listening !== undefined) {
      throw new AppError("server.already_listening", "The app listens already. Call listen once.");
    }
    this.#listening = this.#listen();
    await this.#listening;
  }

  async #listen(): Promise<void> {
    const problem = await this.#life.listen();
    if (problem !== undefined) {
      this.#listening = undefined; // So the program can try again.
      throw new AppError("server.cannot_listen", "The app cannot listen.", [problem]);
    }
    for (const signal of signals) {
      process.on(signal, this.#onSignal);
    }
  }

  /** The first one closes the app, or joins a close that runs. A second one does not wait for what still runs. */
  readonly #onSignal = (): void => {
    if (this.#hadSignal) {
      this.#life.stop();
      return;
    }
    this.#hadSignal = true;
    if (this.#closing !== undefined) {
      return; // Whoever closes the app hears how it ends.
    }
    this.close().catch((error: AppError) => {
      process.exitCode = 1;
      process.stderr.write(`${error.message}\n`);
    });
  };

  close(): Promise<void> {
    this.#closing ??= this.#close();
    return this.#closing;
  }

  async #close(): Promise<void> {
    await this.#listening?.catch(() => undefined);
    this.#life.stop();
    const problems = await this.#life.finish();
    for (const signal of signals) {
      process.off(signal, this.#onSignal);
    }
    if (problems.length > 0) {
      throw new AppError("app.not_stopped", "The app is closed, and not everything stopped in order.", problems);
    }
  }
}

/** Loads the app, opens its database and starts its plugins. If that is not possible, nothing of it is left. */
export async function createApp({ folder, log, signal }: CreateAppOptions): Promise<App> {
  signal?.throwIfAborted();
  listenForRequests();
  const life = new AppLife(resolve(folder), {
    reporterFor: (prepared) => ProgramReporter.for(prepared, log),
    listensFirst: false,
  });
  const stop = () => {
    life.stop();
  };
  signal?.addEventListener("abort", stop);
  try {
    const started = await life.start();
    if (signal?.aborted && started.state === "running") {
      await life.finish();
    }
    signal?.throwIfAborted();
    if (started.state === "failed") {
      const errors = openErrorText();
      errors.write(reportInWords([], log === undefined ? started.warnings : []));
      await errors.end();
      throw new AppError("app.not_started", "The app cannot start.", started.problems);
    }
    return new OpenedApp(life);
  } finally {
    signal?.removeEventListener("abort", stop);
  }
}
