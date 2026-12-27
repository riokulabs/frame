// A question that sees everything that was saved before the request began, by whomever (RFC 74 rules 9 to 15).
import type { Session } from "@unpublished/database";

/** One database server never gives anything older, so there is nothing to do. */
export function checkStrong({ isInCluster }: Pick<Session, "isInCluster">, isStrong: unknown): void {
  if (isStrong !== undefined && typeof isStrong !== "boolean") {
    throw new TypeError("strong: expected true or false.");
  }
  if (isStrong && isInCluster) {
    throw new Error(
      'On a cluster, a question cannot have this yet: "strong". Take it out, or use one database server.',
    );
  }
}
