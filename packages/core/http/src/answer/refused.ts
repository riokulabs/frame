// What a request hears that got no connection to the database, because too many wanted one (RFC 64 rules 15 to 17).
import { randomInt } from "node:crypto";
import type { Failure } from "@unpublished/contracts";

export interface Refused {
  /** So many wait that it hardly had a chance. */
  readonly isShort: boolean;
  /** Its own workspace asks too much, beside others. */
  readonly takesTooMuch: boolean;
  /** The setting of the limit. Absent: that of the turns for a connection. */
  readonly limit?: string;
}
/** Of the request that runs now. Nothing: it had its connections, so another reason stands behind the failure. */
export type WhyRefused = () => Refused | undefined;

const isBusy: readonly string[] = ["system.busy", "workspace.unavailable"];

/**
 * It names no other workspace, and no number of one. At random, so that not all come back at the same moment.
 * `mayHaveActed`: something may have happened already, here or outside of the app, such as a payment. Then nobody is told
 * to send it again, whatever the reason is.
 */
export function withReason(failure: Failure, why: WhyRefused | undefined, mayHaveActed = false): Failure {
  if (!isBusy.includes(failure.code)) {
    return failure;
  }
  if (mayHaveActed) {
    return { code: "system.outcome_unknown" };
  }
  const refused = why?.();
  if (refused === undefined) {
    return failure;
  }
  const retryAfterSeconds = refused.isShort ? randomInt(2, 11) : randomInt(1, 6);
  return refused.takesTooMuch
    ? { code: "limit.exceeded", limit: refused.limit ?? "core.turns", retryAfterSeconds }
    : { code: "system.busy", retryAfterSeconds };
}
