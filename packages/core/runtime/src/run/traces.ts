// The traces of a running app, for the tool of whoever runs it (RFC 72 rules 23 to 28, 31 and 32). A name in them is one that
// the app knew when it started. Without an address for traces, none of this is made.
import type { ActionAnswer, PartValues, Telemetry, TraceLink } from "@unpublished/contracts";
import { inTrace, type PartEnd, partOf, type TakenJob, Trace } from "@unpublished/database";
import type { ServerOptions } from "@unpublished/http";
import { failedEvent, faultCodeIn, isOurFault, otherName } from "../observe/observe.ts";
import type { PreparedApp } from "../prepare/prepare.ts";
import { labelsOfRequest } from "./request-numbers.ts";

type RequestOfServer = Parameters<NonNullable<ServerOptions<unknown>["around"]>>[0];

export interface TracedRequest {
  /** What `run` does belongs to the request. */
  inside<T>(run: () => T): T;
  /** Its time is over: the answer begins, or nobody waits for it any more. */
  stop(): void;
  /** Hands it over. */
  end(scheme: string, workspace: string | undefined): void;
}
export interface TracedJob {
  inside<T>(run: () => T): T;
  /** `error`: what was thrown. Only the first call counts. */
  end(failed?: { readonly error: unknown }): void;
}

export class AppTraces {
  readonly #send: Telemetry["trace"];
  /** Those at fixed times. No request has promised them. */
  readonly #scheduled: ReadonlySet<string>;
  /** Each action with the plugin that has it, or nothing. */
  readonly #actions: ReadonlyMap<string, string | undefined>;

  constructor(send: Telemetry["trace"], { actions, app, jobs }: Pick<PreparedApp, "actions" | "app" | "jobs">) {
    this.#send = send;
    this.#scheduled = new Set([...jobs].flatMap(([name, { schedule }]) => (schedule === undefined ? [] : [name])));
    const plugins = new Set(app.plugins.map(({ key }) => key));
    this.#actions = new Map(
      actions.catalog.map(({ name }) => {
        const [first = ""] = name.split(".");
        return [name, plugins.has(first) ? first : undefined];
      }),
    );
  }

  request(request: Pick<RequestOfServer, "number" | "failure" | "ended" | "traceLink">): TracedRequest {
    const { number, traceLink } = request;
    const trace = new Trace({ kind: "request", name: "request" });
    return {
      inside: (run) => inTrace(trace, run),
      stop: () => trace.stop(),
      end: (scheme, workspace) => {
        const ended = request.ended();
        if (ended === undefined) {
          return; // The question whether the app is ready.
        }
        const { "error.type": status, ...labels } = labelsOfRequest(ended, scheme);
        const { "http.request.method": method, "http.route": route } = labels;
        const code = request.failure === undefined ? status : failedEvent(request.failure).name;
        this.#hand(number, traceLink, workspace, trace, {
          name: route === undefined ? method : `${method} ${route}`,
          ...(status !== undefined && { failed: code }),
          values: { ...labels, "fw.request": number },
        });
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
        const link = this.#scheduled.has(name) ? undefined : { trace: request };
        this.#hand(run, link, workspaceId, trace, {
          failed: code,
          values: { "fw.request": request, "fw.run": run },
        });
      },
    };
  }

  action(name: string, run: () => Promise<ActionAnswer>): Promise<ActionAnswer> {
    const plugin = this.#actions.get(name);
    const known = this.#actions.has(name) ? name : otherName;
    const values = plugin === undefined ? {} : { "fw.plugin": plugin };
    return partOf({ kind: "action", name: known, values }, run, endOfAction, faultCodeIn);
  }

  #hand(
    number: string,
    link: TraceLink | undefined,
    workspace: string | undefined,
    trace: Trace,
    { values, ...last }: PartEnd & { readonly name?: string } = {},
  ): void {
    const own: PartValues = { ...(workspace !== undefined && { "fw.workspace": workspace }) };
    const parts = trace.end({
      ...last,
      values: { ...values, ...own, ...(trace.leftOut > 0 && { "fw.left_out": trace.leftOut }) },
    });
    this.#send({ number, links: link === undefined ? [] : [link], parts });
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
