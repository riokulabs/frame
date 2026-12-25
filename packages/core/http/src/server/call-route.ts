// Lets a route of the app answer one request that passed the checks.
import type { Failure } from "@unpublished/contracts";
import { headersOfAll, problemOf } from "../answer/answer.ts";
import type { PassedToRoute, RouteOutcome, RouteRequest } from "../checks/checks.ts";
import { BodyError, type BodyLimits, bodyOf } from "../request/request.ts";
import type { RunningRequest } from "./running-requests.ts";

export interface RouteFault {
  readonly event: "system.unexpected";
  readonly request: string;
  readonly error: unknown;
}

interface RouteOptions {
  readonly limits: BodyLimits;
  readonly report: (entry: RouteFault) => void;
}

export async function callRoute<Asker>(
  { request, call, member, headers }: PassedToRoute<Asker>,
  running: RunningRequest,
  { limits, report }: RouteOptions,
): Promise<void> {
  const { number, exchange } = running;
  const { signal } = exchange;
  // The code of the route may go on, or wait for ever for records that it does not get any more. Nothing waits for it.
  const left = new Promise<RouteOutcome>((resolve) => {
    const leave = () => {
      call.end("left");
      // Nobody reads it, but a program that ended its own request still waits until there is an answer.
      resolve({ failure: { code: "system.busy" } });
    };
    if (signal.aborted) {
      leave();
    }
    signal.addEventListener("abort", leave, { once: true });
  });
  let outcome: RouteOutcome;
  try {
    const answer = () => call.answer(requestFor(request, running, limits), member);
    outcome = await (signal.aborted ? left : Promise.race([answer(), left]));
  } catch (error) {
    report({ event: "system.unexpected", request: number, error });
    outcome = { failure: { code: "system.unexpected" } };
  } finally {
    call.end("answered");
  }
  if (running.isBrokenOff) {
    return; // It has another answer already, or none.
  }
  const answer =
    outcome.failure === undefined
      ? { ...outcome, headers: { ...headersOfAll, ...outcome.headers } }
      : problemOf(outcome.failure, { request: number });
  await exchange.send({ ...answer, headers: { ...answer.headers, ...headers } });
}

function requestFor(
  { method, query }: PassedToRoute<unknown>["request"],
  { exchange }: RunningRequest,
  limits: BodyLimits,
): RouteRequest {
  const { bytes, json } = bodyOf(exchange.incoming, limits, () => exchange.goOn());
  const { "content-length": length, "transfer-encoding": pieces } = exchange.incoming.headers;
  return {
    query,
    async hasBody() {
      if (length !== undefined || pieces !== undefined) {
        return pieces !== undefined || Number(length) > 0;
      }
      // A Request that a program hands in needs neither of these headers.
      const read = method === "GET" || method === "HEAD" ? undefined : await outcomeOf(bytes());
      return read !== undefined && ("failure" in read || read.value.length > 0);
    },
    json: () => outcomeOf(json()),
  };
}

/** A body that cannot be taken is a refusal that the caller hears. Everything else that fails is thrown on. */
const outcomeOf = <Value>(body: Promise<Value>): Promise<{ readonly value: Value } | { readonly failure: Failure }> =>
  body.then(
    (value) => ({ value }),
    (error: unknown) => {
      if (error instanceof BodyError) {
        return { failure: { code: error.code, message: error.message } };
      }
      throw error;
    },
  );
