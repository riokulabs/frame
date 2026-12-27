// All that a running app counts for the tool of whoever runs it (RFC 30 rules 25 to 30, RFC 72 rules 21 and 22). A label has
// only what the app knew when it started, so none can hold a company, a person or a record. Without an address, none of this
// is made.
import type { ActionAnswer, Telemetry, TelemetryStart } from "@unpublished/contracts";
import { type Database, type PoolWatch, workNow } from "@unpublished/database";
import type { EndedRequest } from "@unpublished/http";
import type { EndedTry } from "@unpublished/jobs";
import { isOurFault, otherName } from "../observe/observe.ts";
import type { PreparedApp } from "../prepare/prepare.ts";
import type { Reporter } from "./reporter.ts";
import { labelsOfRequest } from "./request-numbers.ts";

type Kinds = TelemetryStart["numbers"]["kinds"];
type Result = "ok" | "refused" | "failed";

/** In seconds, as the standard for `http.server.request.duration` has them. */
const steps = [0.005, 0.01, 0.025, 0.05, 0.075, 0.1, 0.25, 0.5, 0.75, 1, 2.5, 5, 7.5, 10];
/** A job may run for 15 minutes. */
const stepsOfJob = [0.01, 0.05, 0.1, 0.5, 1, 5, 10, 30, 60, 300, 900];
const shortSteps = [0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5];
/** More than the methods and codes that one route ever has together. */
const mostOfOneRoute = 100;
const mostMeasures = 1_000;
const results = 3;
const loopEveryMs = 500;
const answerMs = 5_000;
/** The refusals by a limit or a rush. */
const refusals: ReadonlySet<string> = new Set(["limit.exceeded", "system.busy"]);

export class AppNumbers implements PoolWatch {
  readonly #actions: ReadonlySet<string>;
  readonly #jobs: ReadonlySet<string>;
  readonly #routes: number;
  readonly #reporter: Pick<Reporter, "numbersNotSent" | "numbersSentAgain" | "lostEntries">;
  readonly #measures = new Set<string>();
  #telemetry: Telemetry | undefined;
  #database: Database | undefined;
  #loop: NodeJS.Timeout | undefined;
  #waiting = 0;
  #failedInARow = 0;

  constructor({ actions, jobs, entries }: Pick<PreparedApp, "actions" | "jobs" | "entries">, reporter: Reporter) {
    this.#actions = new Set(actions.catalog.map(({ name }) => name));
    this.#jobs = new Set(jobs.keys());
    this.#routes = entries.entries.filter(({ kind }) => kind === "route").length;
    this.#reporter = reporter;
  }

  get kinds(): Kinds {
    const histogram = (description: string, mostLabels: number, own = steps) =>
      ({ kind: "histogram", unit: "s", description, steps: own, mostLabels }) as const;
    const counter = (unit: string, description: string, mostLabels = 1) =>
      ({ kind: "counter", unit, description, mostLabels }) as const;
    return {
      "http.server.request.duration": histogram(
        "From the head of a request to the beginning of its answer.",
        (this.#routes + 1) * mostOfOneRoute,
      ),
      "fw.action.duration": histogram("How long an action took.", (this.#actions.size + 1) * results),
      "fw.job.duration": histogram("How long one try of a job took.", (this.#jobs.size + 1) * results, stepsOfJob),
      "fw.measure.duration": histogram("What the code of the app measures.", (mostMeasures + 1) * results),
      "fw.db.pool.wait": histogram("How long a call waited for a connection to the database.", 1, shortSteps),
      "fw.eventloop.delay": histogram("How much later than planned the process came to its next work.", 1, shortSteps),
      "fw.db.transaction.retries": counter("{retry}", "Transactions run again, because another one was in their way."),
      "fw.http.refused": counter("{request}", "Requests refused by a limit or a rush.", refusals.size),
      "fw.job.oldest_age": {
        ...{ kind: "gauge", unit: "s", description: "How long the oldest job is due that nobody has begun." },
        now: () => this.#oldestAge(),
      },
      "fw.db.pool.waiting": {
        ...{ kind: "gauge", unit: "{call}", description: "How many calls wait for a connection to the database now." },
        now: async () => (this.#database === undefined ? undefined : this.#waiting),
      },
      "fw.log.dropped": {
        ...{ kind: "total", unit: "{entry}", description: "Entries of the log that did not arrive." },
        now: async () => this.#reporter.lostEntries(),
      },
    };
  }

  begin(telemetry: Telemetry): void {
    this.#telemetry = telemetry;
    let planned = performance.now() + loopEveryMs;
    this.#loop = setInterval(() => {
      const now = performance.now();
      telemetry.number("fw.eventloop.delay", Math.max(0, now - planned) / 1_000);
      planned = now + loopEveryMs;
    }, loopEveryMs).unref();
  }

  /** From now on, the numbers about jobs and connections are there. */
  opened(database: Database): void {
    this.#database = database;
  }

  /** Sends what is left. A second call has nothing to do. */
  async close(milliseconds: number): Promise<void> {
    clearInterval(this.#loop);
    const telemetry = this.#telemetry;
    this.#telemetry = undefined;
    this.#database = undefined;
    await telemetry?.close(milliseconds);
  }

  onSent(isSent: boolean): void {
    if (!isSent) {
      this.#failedInARow += 1;
      if (this.#failedInARow === 1) {
        this.#reporter.numbersNotSent();
      }
    } else if (this.#failedInARow > 0) {
      this.#reporter.numbersSentAgain(this.#failedInARow);
      this.#failedInARow = 0;
    }
  }

  request(ended: EndedRequest, scheme: string, tookMs: number, failure: string | undefined): void {
    this.#telemetry?.number("http.server.request.duration", tookMs / 1_000, labelsOfRequest(ended, scheme));
    if (failure !== undefined && refusals.has(failure)) {
      this.#telemetry?.number("fw.http.refused", 1, { code: failure });
    }
  }

  async action(name: string, run: () => Promise<ActionAnswer>): Promise<ActionAnswer> {
    const began = performance.now();
    const tell = (result: Result) =>
      this.#telemetry?.number("fw.action.duration", (performance.now() - began) / 1_000, {
        action: this.#actions.has(name) ? name : otherName,
        result,
      });
    try {
      const answer = await run();
      tell(answer.ok ? "ok" : resultOf(answer.code));
      return answer;
    } catch (error) {
      tell("failed");
      throw error;
    }
  }

  /** The label is `name`: Prometheus calls the app itself `job`, and would put all jobs into one. */
  job({ name, result, milliseconds }: Pick<EndedTry, "name" | "result" | "milliseconds">): void {
    const known = this.#jobs.has(name) ? name : otherName;
    this.#telemetry?.number("fw.job.duration", milliseconds / 1_000, { name: known, result });
  }

  /** `name` stands in the code of the app. */
  measure(name: string, tookMs: number, hasFailed: boolean): void {
    if (this.#measures.size < mostMeasures) {
      this.#measures.add(name);
    }
    this.#telemetry?.number("fw.measure.duration", tookMs / 1_000, {
      name: this.#measures.has(name) ? name : otherName,
      result: hasFailed ? "failed" : "ok",
    });
  }

  waits(by: 1 | -1): void {
    this.#waiting += by;
  }

  waited(milliseconds: number): void {
    this.#telemetry?.number("fw.db.pool.wait", milliseconds / 1_000);
  }

  repeats(): void {
    this.#telemetry?.number("fw.db.transaction.retries", 1);
  }

  /** Beside the pool, so it has its answer also while every connection is in use. */
  async #oldestAge(): Promise<number | undefined> {
    if (this.#database === undefined) {
      return undefined;
    }
    try {
      const { oldestMs = 0 } = await workNow(this.#database, AbortSignal.timeout(answerMs), answerMs);
      return oldestMs / 1_000;
    } catch {
      return undefined; // The database is away. Other numbers say so.
    }
  }
}

const resultOf = (code: string): Result => (isOurFault(code) ? "failed" : "refused");
