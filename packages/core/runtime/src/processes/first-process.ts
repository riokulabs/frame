// The process that starts the others, passes on what they write and each stop, and ends when all of them have ended.
import cluster, { type Worker } from "node:cluster";
import { safeText } from "@unpublished/contracts";
import { Lines } from "./lines.ts";
import { isState, type ProcessState, type StopSignal, variableFor } from "./other-process.ts";

/** In milliseconds. By itself, an app needs less for its stop. */
const longestStop = 45_000;

interface Start {
  readonly app: string;
  /** Those of each process, so there are as many processes. */
  readonly variables: readonly Readonly<Record<string, string>>[];
  /** Of Node.js. */
  readonly options: readonly string[];
}

/** Gives the exit code, once all of them have ended. */
export async function runOthers(start: Start): Promise<number> {
  cluster.schedulingPolicy = cluster.SCHED_RR;
  cluster.setupPrimary({
    execArgv: [...process.execArgv, ...start.options],
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  return new FirstProcess(start).run();
}

class FirstProcess {
  readonly #start: Start;
  readonly #output = new Lines(process.stdout);
  readonly #errors = new Lines(process.stderr);
  readonly #living = new Set<Worker>();
  readonly #running = new Set<Worker>();
  /** Those that hear a stop. One that still loads its code does not. */
  readonly #listening = new Set<Worker>();
  /** Every one that came, in this order. */
  readonly #stops: StopSignal[] = [];
  readonly #allEnded = Promise.withResolvers<number>();
  #hasRun = false;
  #hasFailedStop = false;

  constructor(start: Start) {
    this.#start = start;
  }

  async run(): Promise<number> {
    process.on("SIGTERM", () => this.#stop("SIGTERM")).on("SIGINT", () => this.#stop("SIGINT"));
    this.#begin(1); // Alone at first, so a mistake in the app is said once.
    const code = await this.#allEnded.promise;
    await Promise.all([this.#output.end(), this.#errors.end()]);
    return code;
  }

  #begin(number: number): void {
    const worker = cluster.fork({ ...this.#start.variables[number - 1], ...variableFor(number) });
    this.#living.add(worker);
    const { stdout, stderr } = worker.process;
    if (stdout !== null && stderr !== null) {
      this.#output.add(stdout);
      this.#errors.add(stderr);
    }
    worker.on("message", (message: unknown) => {
      if (isState(message)) {
        this.#hears(worker, message.state);
      }
    });
    worker.on("error", () => {}); // A message that did not arrive, because the process has ended.
    worker.on("exit", (code: number | null) => this.#ended(worker, code ?? 1));
  }

  #hears(worker: Worker, state: ProcessState): void {
    if (!this.#listening.has(worker)) {
      this.#listening.add(worker);
      for (const signal of this.#stops) {
        sendStop(worker, signal);
      }
    }
    if (state === "running") {
      this.#runs(worker);
    }
  }

  get #isStopping(): boolean {
    return this.#stops.length > 0;
  }

  #runs(worker: Worker): void {
    this.#running.add(worker);
    const { app, variables } = this.#start;
    if (!this.#hasRun && !this.#isStopping) {
      for (let number = 2; number <= variables.length; number += 1) {
        this.#begin(number);
      }
    }
    this.#hasRun = true;
    if (this.#running.size === variables.length) {
      this.#output.say(`${safeText(app)} is running, with ${variables.length} processes\n`);
    }
  }

  /** `code` is 1 if a signal ended it. */
  #ended(worker: Worker, code: number): void {
    this.#living.delete(worker);
    this.#listening.delete(worker);
    this.#hasFailedStop ||= this.#isStopping && code !== 0;
    if (this.#living.size > 0) {
      return;
    }
    if (this.#isStopping) {
      this.#allEnded.resolve(this.#hasFailedStop ? 1 : 0);
    } else {
      this.#allEnded.resolve(this.#hasRun ? 1 : code);
    }
  }

  /** Each signal is passed on: the second one makes the stop faster, as in an app with one process. */
  #stop(signal: StopSignal): void {
    if (!this.#isStopping) {
      setTimeout(() => {
        for (const worker of this.#living) {
          worker.process.kill("SIGKILL"); // Code that never ends hears nothing else.
        }
      }, longestStop).unref();
    }
    this.#stops.push(signal);
    for (const worker of this.#listening) {
      sendStop(worker, signal);
    }
  }
}

/** The process may have ended a moment ago. */
const sendStop = (worker: Worker, signal: StopSignal) => worker.send({ stop: signal }, () => {});
