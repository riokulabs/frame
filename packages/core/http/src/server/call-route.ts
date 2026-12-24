// Lets a route of the app answer one request that passed the checks.
import { headersOfAll, problemOf, transmit } from "../answer/answer.ts";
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
  let outcome: RouteOutcome;
  try {
    outcome = await call.answer(member);
  } catch (error) {
    report({ event: "system.unexpected", request: number, error });
    outcome = { failure: { code: "system.unexpected" } };
  } finally {
    call.end();
  }
  if (running.isBrokenOff) {
    return; // It has another answer already, or none.
  }
  const answer =
    outcome.failure === undefined
      ? { ...outcome, headers: { ...headersOfAll, ...outcome.headers } }
      : problemOf(outcome.failure, { request: number });
  await transmit(exchange, { ...answer, headers: { ...answer.headers, ...headers } });
}
