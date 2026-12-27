// A look at those who listen in one company (RFC 68 rules 27 to 31 and 39). It takes the same way as a request: the same
// checks, and one transaction for all that it reads.
import { randomBytes } from "node:crypto";
import { standIn, withPlace } from "@unpublished/database";
import { Together } from "../live/live.ts";
import { inRequest, isInRequest, type NotAwaited, perRequest } from "./request-context.ts";

const lookOfNow = perRequest(() => ({ together: undefined as Together | undefined, end: async () => {} }));

/** Nothing in the request of somebody, who asks alone. */
export const togetherNow = (): Together | undefined => (isInRequest() ? lookOfNow().together : undefined);

export interface Look {
  readonly workspaceId: string;
  readonly works: readonly (() => Promise<void>)[];
  readonly signal: AbortSignal;
}
/** Rejects only if one of them has a fault. It belongs to no request: the ones that began the streams can be long over. */
export async function lookAtAll(
  { workspaceId, works, signal }: Look,
  notAwaited: (entry: NotAwaited) => void,
): Promise<void> {
  signal.throwIfAborted();
  // `signal` lives as long as the server. What stays on it would keep every look in memory.
  const own = new AbortController();
  const leave = () => own.abort(signal.reason);
  signal.addEventListener("abort", leave, { once: true });
  const running = {
    ...{ number: randomBytes(16).toString("hex"), signal: own.signal },
    onLeft: (listener: () => void) => own.signal.addEventListener("abort", listener, { once: true }),
  };
  try {
    const outcomes = await inRequest(running, notAwaited, () => {
      const together = new Together();
      lookOfNow().together = together;
      return withPlace(() => {
        standIn(workspaceId, { asJob: true }); // Behind the requests of the company, as its jobs.
        return together.run(works);
      });
    });
    const failed = outcomes.find((one) => one.status === "rejected");
    if (failed !== undefined) {
      throw failed.reason;
    }
  } finally {
    signal.removeEventListener("abort", leave);
  }
}
