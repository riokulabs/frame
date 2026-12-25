// What a route answers: the value of its code as it is sent, or a refusal that the caller may hear.
import type { Failure } from "@unpublished/contracts";

export interface RouteAnswer {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
}

/** The caller hears of it, with its code. */
export class RouteRefusal extends Error {
  readonly code: string;
  readonly failure: Failure;
  /** The author of the route has to change something, so it belongs in the log too. */
  readonly isFaultOfRoute: boolean;

  constructor(failure: Failure, isFaultOfRoute = false) {
    super(failure.message);
    this.code = failure.code;
    this.failure = failure;
    this.isFaultOfRoute = isFaultOfRoute;
  }
}

/** Throws a `TypeError` for a value that cannot be sent. */
export function routeAnswerFrom(value: unknown): RouteAnswer {
  if (value === undefined) {
    return { status: 204, headers: {} };
  }
  if (typeof value === "string") {
    return { status: 200, headers: { "content-type": "text/plain; charset=utf-8" }, body: value };
  }
  if (value instanceof Response) {
    throw new TypeError("A route cannot return a Response yet. Return the value itself.");
  }
  const body: string | undefined = JSON.stringify(value); // It throws for a BigInt, and for one that holds itself.
  if (body === undefined) {
    throw new TypeError(`A route cannot return a ${typeof value}.`);
  }
  return { status: 200, headers: { "content-type": "application/json" }, body };
}
