// The process that starts the others, passes on what they write and each stop, replaces one that ends or hangs, and ends
// when all of them have ended.
import cluster, { type Worker } from "node:cluster";
import type { Log } from "../observe/observe.ts";
import { HandedOver } from "./handed-over.ts";
import { Lines } from "./lines.ts";
import { isState, type ProcessState, type StopSignal, variableFor } from "./other-process.ts";

/** In milliseconds. By itself, an app needs less for its stop. */
const longestStop = 45_000;
/** A process says every 5 seconds that it lives. After this, code that never ends holds it up. */
const longestSilence = 30_000;
/** For so long nobody has answered, so whatever runs the app has to hear of it. */
const longestWithoutAny = 60_000;
const lookEach = 1_000;
/** If this process itself stood still for so long, it has heard nothing, and that says nothing about the others. */
const stoodStill = 5_000;
/** In seconds, before the next try for a process that ended before it ran. After the last one it stays the same. */
const pauses = [1, 2, 4, 8, 16, 30] as const;

interface Start {
  /** Those of each process, so there are as many processes. */
  readonly variables: readonly Readonly<Record<string, string>>[];
  readonly log: Pick<Log, "add">;
}
/** What it needs of a process that it starts. */
export type StartedProcess = Pick<Worker, "on" | "send"> & {
  /** Without a `pid`, Node.js could not make it. */
  readonly process: Pick<Worker["process"], "stdout" | "stderr" | "kill" | "pid">;
};
/** How one ended. `reason` is the code of Node.js for one that could not be made, such as `EAGAIN`. */
type End = { readonly code: number } | { readonly signal: string } | { readonly reason: string };
interface Running {
  readonly number: number;
  readonly worker: StartedProcess;
  state: ProcessState;
  heardAt: number;
  /** Whether it hears a stop. One that still loads its code does not. */
  isListening: boolean;
  /** Whether it has answered requests. */
  hasRun: boolean;
}

/** `options` are those of Node.js. Gives the exit code, once all of them have ended. */
export function runOthers({ options, ...start }: Start & { readonly options: readonly string[] }): Promise<number> {
  cluster.schedulingPolicy = cluster.SCHED_RR;
  cluster.setupPrimary({
    execArgv: [...process.execArgv, ...options],
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  const handedOver = new HandedOver();
  return new FirstProcess(start, (variables) => handedOver.watch(cluster.fork(variables))).run();
}

export class FirstProcess {
  readonly #start: Start;
  readonly #fork: (variables: Readonly<Record<string, string>>) => StartedProcess;
  readonly #now: () => number;
  readonly #output = new Lines(process.stdout);
  readonly #errors = new Lines(process.stderr);
  readonly #living = new Set<Running>();
  /** By the number of the process, how often in a row it ended before it ran. */
  readonly #failures = new Map<number, number>();
  readonly #allEnded = Promise.withResolvers<number>();
  /** Until all of them have run once: those that have. */
  readonly #haveRun = new Set<number>();
  /** Every one that came, in this order. */
  readonly #stops: StopSignal[] = [];
  #hasFailed = false;
  #lookedAt: number;
  /** When a process ran or waited for its database for the last time. */
  #lastSeenWell: number;

  /** `now` goes only forward, also if somebody sets the clock of the computer back. */
  constructor(
    start: Start,
    fork: (variables: Readonly<Record<string, string>>) => StartedProcess,
    now: () => number = () => performance.now(),
  ) {
    this.#start = start;
    this.#fork = fork;
    this.#now = now;
    this.#lookedAt = now();
    this.#lastSeenWell = now();
  }

  async run(): Promise<number> {
    const onSignal = (signal: NodeJS.Signals) => this.#stop(signal as StopSignal);
    process.on("SIGTERM", onSignal).on("SIGINT", onSignal);
    this.#begin(1); // Alone at first, so a mistake in the app is said once.
    const timer = setInterval(() => this.#look(), lookEach);
    const code = await this.#allEnded.promise;
    clearInterval(timer);
    process.off("SIGTERM", onSignal).off("SIGINT", onSignal);
    await Promise.all([this.#output.end(), this.#errors.end()]);
    return code;
  }

  #begin(number: number): void {
    let worker: StartedProcess;
    try {
      worker = this.#fork({ ...this.#start.variables[number - 1], ...variableFor(number) });
    } catch (error) {
      this.#notMade(number, error); // Node.js throws for some reasons, such as too little memory.
      return;
    }
    const one: Running = { number, worker, state: "starting", heardAt: this.#now(), isListening: false, hasRun: false };
    this.#living.add(one);
    const { stdout, stderr } = worker.process;
    if (stdout && stderr) {
      this.#output.add(stdout);
      this.#errors.add(stderr);
    }
    worker.on("message", (message: unknown) => {
      if (isState(message)) {
        one.heardAt = this.#now();
        this.#hears(one, message.state);
      }
    });
    worker.on("error", (error) => {
      // Otherwise it is a message that did not arrive, because the process has ended.
      if (worker.process.pid === undefined && this.#living.delete(one)) {
        this.#notMade(number, error);
      }
    });
    worker.on("exit", (code: number | null, signal: string | null) => this.#ended(one, code, signal));
  }

  get #isStopping(): boolean {
    return this.#stops.length > 0;
  }

  #hears(one: Running, state: ProcessState): void {
    if (!one.isListening) {
      one.isListening = true;
      for (const signal of this.#stops) {
        sendStop(one, signal);
      }
    }
    const isNews = state === "running" && one.state !== "running";
    one.state = state;
    if (!isNews) {
      return;
    }
    one.hasRun = true;
    this.#lastSeenWell = this.#now();
    this.#failures.delete(one.number);
    const { variables, log } = this.#start;
    const count = variables.length;
    if (this.#haveRun.size === 0 && !this.#isStopping) {
      for (let number = 2; number <= count; number += 1) {
        this.#begin(number);
      }
    }
    if (this.#haveRun.size < count && this.#haveRun.add(one.number).size === count) {
      log.add("processes.running", { values: { count } });
    }
  }

  /** It counts as one that ended before it ran. */
  #notMade(number: number, error: unknown): void {
    if (this.#isStopping) {
      this.#hasFailed = true;
      this.#endIfAllHave();
    } else if (this.#haveRun.size === 0) {
      this.#allEnded.reject(error);
    } else {
      const { code } = error as { readonly code?: unknown };
      this.#replace({ number, hasRun: false }, { reason: typeof code === "string" ? code : "UNKNOWN" });
    }
  }

  #ended(one: Running, code: number | null, signal: string | null): void {
    this.#living.delete(one);
    if (this.#isStopping) {
      this.#hasFailed ||= code !== 0;
      this.#endIfAllHave();
    } else if (this.#haveRun.size === 0) {
      this.#allEnded.resolve(code ?? 1); // It has said why, and another one would say the same.
    } else {
      this.#replace(one, signal === null ? { code: code ?? 1 } : { signal });
    }
  }

  #replace({ number, hasRun }: Pick<Running, "number" | "hasRun">, end: End): void {
    const failures = this.#failures.get(number) ?? 0;
    const againIn = hasRun ? 0 : (pauses[failures] ?? pauses[pauses.length - 1] ?? 0);
    if (hasRun) {
      this.#lastSeenWell = this.#now();
    } else {
      this.#failures.set(number, failures + 1);
    }
    this.#start.log.add("process.ended", { process: number, values: { ...end, againIn } });
    setTimeout(() => {
      if (!this.#isStopping) {
        this.#begin(number);
      }
    }, againIn * 1000);
  }

  #look(): void {
    const now = this.#now();
    const hasStoodStill = now - this.#lookedAt > stoodStill;
    this.#lookedAt = now;
    if (this.#isStopping) {
      return;
    }
    for (const one of this.#living) {
      if (hasStoodStill) {
        one.heardAt = now;
      } else if (now - one.heardAt >= longestSilence) {
        const seconds = Math.round((now - one.heardAt) / 1000);
        this.#start.log.add("process.silent", { process: one.number, values: { seconds } });
        one.heardAt = now; // Its end comes in a moment.
        one.worker.process.kill("SIGKILL"); // Code that never ends hears nothing else.
      }
    }
    if (hasStoodStill || [...this.#living].some(({ state }) => state !== "starting")) {
      this.#lastSeenWell = now;
    } else if (now - this.#lastSeenWell >= longestWithoutAny) {
      this.#hasFailed = true;
      this.#stop("SIGTERM");
    }
  }

  /** Each signal is passed on: the second one makes the stop faster, as in an app with one process. */
  #stop(signal: StopSignal): void {
    if (!this.#isStopping) {
      setTimeout(() => {
        for (const { worker } of this.#living) {
          worker.process.kill("SIGKILL");
        }
      }, longestStop).unref();
    }
    this.#stops.push(signal);
    for (const one of this.#living) {
      if (one.isListening) {
        sendStop(one, signal);
      }
    }
    this.#endIfAllHave(); // Each of them may have ended a moment ago, and waits to be replaced.
  }

  #endIfAllHave(): void {
    if (this.#living.size === 0) {
      this.#allEnded.resolve(this.#hasFailed ? 1 : 0);
    }
  }
}

/** The process may have ended a moment ago. */
const sendStop = ({ worker }: Running, signal: StopSignal) => worker.send({ stop: signal }, () => {});
