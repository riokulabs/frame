// The traces of a running app, for the tool of whoever runs it (RFC 72 rules 23 to 34). A name in them is one that
// the app knew when it started. Without an address for traces, none of this is made.
import type { ActionAnswer, PartValues, Telemetry, TraceLink } from "@unpublished/contracts";
import { inTrace, type PartEnd, partOf, type TakenJob, Trace } from "@unpublished/database";
import type { ServerOptions } from "@unpublished/http";
import { failedEvent, faultCodeIn, isOurFault, otherName } from "../observe/observe.ts";
import type { PreparedApp } from "../prepare/prepare.ts";
import { refusals } from "./numbers.ts";
import type { Reporter } from "./reporter.ts";
import type { RequestLabels } from "./request-numbers.ts";

type RequestOfServer = Parameters<NonNullable<ServerOptions<unknown>["around"]>>[0];

export interface TracedRequest {
  /** What `run` does belongs to the request. */
  inside<T>(run: () => T): T;
  /** Its time is over: the answer begins, or nobody waits for it any more. */
  stop(): void;
  /** Hands it over, if it is one of those that are kept. `tookMs` is the time until its answer began. */
  end(labels: RequestLabels, tookMs: number, workspace: string | undefined): void;
}
export interface TracedJob {
  inside<T>(run: () => T): T;
  /** `error`: what was thrown. Only the first call counts. */
  end(failed?: { readonly error: unknown }): void;
}

/**
 * Refused by a limit or a rush, or the database cannot be reached. Then thousands of requests get the same, some after a long wait,
 * and none of them says anything about the code of the app. They would take the place of those that do.
 */
const saysNothing: ReadonlySet<string> = new Set([...refusals, "workspace.unavailable"]);

interface Handed {
  readonly number: string;
  readonly link: TraceLink | undefined;
  readonly workspace: string | undefined;
  readonly trace: Trace;
  readonly matters: boolean;
}

/** Says once that traces are lost, and once that all arrive again. Call what it gives after each round of sendings. */
export function tracesReport(reporter: Pick<Reporter, "tracesNotSent" | "tracesSentAgain">) {
  let dropped = 0;
  let isTold = false;
  return (isSent: boolean, lost: number): void => {
    dropped += lost;
    if (!isSent || lost > 0) {
      if (!isTold) {
        isTold = true;
        reporter.tracesNotSent();
      }
    } else if (isTold) {
      reporter.tracesSentAgain(dropped);
      [dropped, isTold] = [0, false];
    }
  };
}

export class AppTraces {
  readonly #send: Telemetry["trace"];
  /** Those at fixed times. No request has promised them. */
  readonly #scheduled: ReadonlySet<string>;
  /** `core.slowMs` */
  readonly #slowMs: number;
  /** Of those that neither failed nor were slow. */
  readonly #share: number;
  /** Each action with the plugin that has it, or nothing. */
  readonly #actions: ReadonlyMap<string, string | undefined>;

  constructor(
    send: Telemetry["trace"],
    { actions, app, jobs }: Pick<PreparedApp, "actions" | "app" | "jobs">,
    share: number,
  ) {
    this.#send = send;
    this.#slowMs = app.core.get<number>("slowMs");
    this.#share = share;
    this.#scheduled = new Set([...jobs].flatMap(([name, { schedule }]) => (schedule === undefined ? [] : [name])));
    const plugins = new Set(app.plugins.map(({ key }) => key));
    this.#actions = new Map(
      actions.catalog.map(({ name }) => {
        const [first = ""] = name.split(".");
        return [name, plugins.has(first) ? first : undefined];
      }),
    );
  }

  request(request: Pick<RequestOfServer, "number" | "failure" | "traceLink">): TracedRequest {
    const { number } = request;
    const trace = new Trace({ kind: "request", name: "request" });
    return {
      inside: (run) => inTrace(trace, run),
      stop: () => trace.stop(),
      end: ({ "error.type": status, ...labels }, tookMs, workspace) => {
        const { "http.request.method": method, "http.route": route } = labels;
        const { failure } = request;
        const code = failure === undefined ? status : failedEvent(failure).name;
        const matters =
          !(failure !== undefined && saysNothing.has(failure)) && (status !== undefined || tookMs >= this.#slowMs);
        if (!matters && !this.#isChosen(number)) {
          return;
        }
        this.#hand(
          { number, link: request.traceLink, workspace, trace, matters },
          {
            name: route === undefined ? method : `${method} ${route}`,
            ...(status !== undefined && { failed: code }),
            values: { ...labels, "fw.request": number },
          },
        );
      },
    };
  }

  /** One try. It points to the request that promised the job. */
  job({ name, request, workspaceId, try: count }: TakenJob, run: string): TracedJob {
    const trace = new Trace({ kind: "job", name, values: { "fw.try": count } });
    let hasEnded = false;
    return {
      inside: (work) => inTrace(trace, work),
      end: (failed) => {
        if (hasEnded) {
          return;
        }
        hasEnded = true;
        // A job that did not succeed has failed, whatever its code threw.
        const known = failed && faultCodeIn(failed.error);
        const code = failed && (known === undefined || known === "error" ? "job.failed" : known);
        const matters = failed !== undefined; // Jobs are often long, so none is slow.
        if (!matters && !this.#isChosen(request)) {
          return;
        }
        const link = this.#scheduled.has(name) ? undefined : { trace: request };
        this.#hand(
          { number: run, link, workspace: workspaceId, trace, matters },
          {
            failed: code,
            values: { "fw.request": request, "fw.run": run },
          },
        );
      },
    };
  }

  action(name: string, run: () => Promise<ActionAnswer>): Promise<ActionAnswer> {
    const plugin = this.#actions.get(name);
    const known = this.#actions.has(name) ? name : otherName;
    const values = plugin === undefined ? {} : { "fw.plugin": plugin };
    return partOf({ kind: "action", name: known, values }, run, endOfAction, faultCodeIn);
  }

  /** By the number of the request, so its jobs are there if it is there itself. */
  #isChosen(request: string): boolean {
    return Number.parseInt(request.slice(-8), 16) / 2 ** 32 < this.#share;
  }

  #hand(
    { number, link, workspace, trace, matters }: Handed,
    { values, ...last }: PartEnd & { readonly name?: string },
  ): void {
    const own: PartValues = { ...(workspace !== undefined && { "fw.workspace": workspace }) };
    const parts = trace.end({
      ...last,
      values: { ...values, ...own, ...(trace.leftOut > 0 && { "fw.left_out": trace.leftOut }) },
    });
    this.#send({ number, links: link === undefined ? [] : [link], parts, matters });
  }
}

/** Refused is no fault, so such a part has no error. */
function endOfAction(answer: ActionAnswer): PartEnd {
  if (answer.ok) {
    return { values: { "fw.result": "ok" } };
  }
  const isOurs = isOurFault(answer.code);
  return {
    values: { "fw.result": isOurs ? "failed" : "refused" },
    ...(isOurs && { failed: failedEvent(answer.code).name }),
  };
}
