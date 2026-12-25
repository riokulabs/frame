// Answers a Request that a program hands in, without a server.
import type { Failure } from "@unpublished/contracts";
import { type Exchange, problemOf, RequestExchange } from "../answer/answer.ts";
import { usableAddress } from "../request/request.ts";
import { newRequestNumber } from "./running-requests.ts";

export interface RequestFrom {
  /**
   * The address at the other end of the connection. If `core.proxies` names it, the header of the proxy counts, as for a
   * connection of our own. What is no single IP address counts as none.
   */
  readonly address: string | null | undefined;
}
interface FetchOptions {
  /** Has to answer the exchange, or to cut it. */
  readonly begin: (exchange: Exchange) => void;
  /** In milliseconds, until an answer is cut of which the program takes nothing. */
  readonly taking: number;
  readonly report: (entry: {
    readonly event: "system.unexpected";
    readonly request: string;
    readonly error: unknown;
  }) => void;
}

function refused(failure: Failure, number: string): Response {
  const { status, headers, body } = problemOf(failure, { request: number });
  return new Response(body, { status, headers });
}

/** It never rejects, because no program expects that of the code that answers its requests. */
export function makeFetch({ begin, report, taking }: FetchOptions) {
  return async (request: Request, from: RequestFrom): Promise<Response> => {
    try {
      if (request.signal.aborted) {
        return refused({ code: "system.busy" }, newRequestNumber()); // Nobody waits for it, so nothing is begun.
      }
      if (request.bodyUsed || request.body?.locked) {
        const message = "The body of this Request was read already. Hand in the Request first, or a clone.";
        throw Object.assign(new TypeError(message), { code: "request.body_used" });
      }
      // A program in JavaScript can leave out `from`.
      const exchange = new RequestExchange(request, usableAddress((from as RequestFrom | undefined)?.address), taking);
      begin(exchange);
      return await exchange.response;
    } catch (error) {
      const number = newRequestNumber();
      report({ event: "system.unexpected", request: number, error });
      return refused({ code: "system.unexpected" }, number);
    }
  };
}
