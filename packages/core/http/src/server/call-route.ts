// Lets a route of the app answer one request that passed the checks.
import { headersOfAll, problemOf } from "../answer/answer.ts";
import type { PassedToRoute, RouteOutcome } from "../checks/checks.ts";
import type { RunningRequest } from "./running-requests.ts";

export interface RouteFault {
  readonly event: "system.unexpected";
  readonly request: string;
  readonly error: unknown;
}

export async function callRoute<Asker>(
  { call, member, headers }: PassedToRoute<Asker>,
  running: RunningRequest,
  report: (entry: RouteFault) => void,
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
    outcome = await (signal.aborted ? left : Promise.race([call.answer(member), left]));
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
