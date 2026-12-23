// What stops the start of an app because it would be open to others (RFC 31 rules 5 and 11).
import type { AppMode } from "@unpublished/contracts";
import type { CoreValues } from "./mode.ts";

export interface SafetyProblem {
  readonly code: "security.unsafe_start";
  readonly where: readonly string[];
  readonly message: string;
  readonly fix: string;
}

/** The names of this computer, which no other one can reach. */
const ownHosts: readonly string[] = ["127.0.0.1", "::1", "localhost"];

/** Gives no value of a setting (rule 9). An app in production may listen anywhere. */
export function isSafe({ host }: CoreValues, mode: AppMode): readonly SafetyProblem[] {
  return mode === "production" || host === undefined || ownHosts.includes(host)
    ? []
    : [
        {
          code: "security.unsafe_start",
          where: ["core: host"],
          message: "This app runs in development, and core.host would let other computers reach it.",
          fix: 'write "127.0.0.1", "::1" or "localhost", or take it out.',
        },
      ];
}
