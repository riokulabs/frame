// PostgreSQL keeps a plan for a second at most (RFC 16 rules 118 and 119).
import type { Connection } from "../connect/connect.ts";

/** In milliseconds. While there is one record, all indexes look the same, so a plan from then can be the wrong one for many. */
const plansFor = 1000;
const plansSince = new WeakMap<Connection, number>();
export const forget = "DISCARD PLANS";

/** Whether the server has to forget what it has kept on this connection. True counts as done. */
export function hasOldPlans(connection: Connection): boolean {
  const now = performance.now();
  const isOld = now - (plansSince.get(connection) ?? Number.NEGATIVE_INFINITY) >= plansFor;
  if (isOld) {
    plansSince.set(connection, now);
  }
  return isOld;
}

/** Before a statement with a name that goes without a transaction. */
export async function forgetOldPlans(connection: Connection): Promise<void> {
  if (hasOldPlans(connection)) {
    await connection.query(forget, []);
  }
}
