// PostgreSQL keeps a plan for a second at most (RFC 16 rules 118 and 119). While there is one record, all indexes look the same, so a
// plan from then can be the wrong one for many.
import type { Connection } from "../connect/connect.ts";

/** In milliseconds. */
const plansFor = 1000;
/** So many without a name within that time cost more than one message, and what it takes to plan them once more. */
const fromHowMany = 5;
export const forget = "DISCARD PLANS";

interface Plans {
  /** When the server was last told to forget them. */
  since: number;
  /** When a statement went without a name because of that. */
  nameless: readonly number[];
}
const known = new WeakMap<Connection, Plans>();
function plansOn(connection: Connection): Plans {
  const plans = known.get(connection) ?? { since: Number.NEGATIVE_INFINITY, nameless: [] };
  known.set(connection, plans);
  return plans;
}

/** The server has forgotten them. `sent` is when it was told to. */
export function hasForgotten(connection: Connection, sent: number): void {
  known.set(connection, { since: sent, nameless: [] });
}

/** For a transaction that writes: whether it has to begin with that. True counts as done. */
export function hasOldPlans(connection: Connection): boolean {
  const now = performance.now();
  const isOld = now - plansOn(connection).since >= plansFor;
  if (isOld) {
    hasForgotten(connection, now);
  }
  return isOld;
}

/** For a statement by a whole key without a transaction: whether it may have a name, or the server could take an old plan. */
export function mayKeepPlan(connection: Connection): boolean {
  const plans = plansOn(connection);
  const now = performance.now();
  if (now - plans.since < plansFor) {
    return true;
  }
  plans.nameless = [...plans.nameless.filter((at) => now - at < plansFor), now];
  return false;
}

/** When the connection is given back: whether so many went without a name that it pays to tell the server. */
export const paysToForget = (connection: Connection): boolean => plansOn(connection).nameless.length >= fromHowMany;
