// What an operator hears when they ask whether all is well (RFC 30 rules 32 to 38). It names no workspace, person or record.

export interface StatePart {
  /** `unknown`: nobody could find out in time. It never means that all is well. */
  readonly status: "ok" | "problem" | "unknown";
  /** Since when it is so. Absent if it was so before the app started, and for `unknown`. */
  readonly since?: string;
  /** What to do about a problem. */
  readonly fix?: string;
}

export interface AppState {
  /** `problem` if one part is, otherwise `unknown` if one is. */
  readonly status: StatePart["status"];
  readonly release: string;
  /** Both are absent in an app without a database. */
  readonly database?: StatePart & { readonly engine: "postgres" | "mariadb"; readonly code?: string };
  readonly jobs?: StatePart & {
    /** How long the oldest work is due that nobody has begun. Absent if none is due. */
    readonly oldestSeconds?: number;
    /** How many have failed in the last 24 hours. */
    readonly failed?: number;
    /** Work at fixed times that has failed and was not done since, 20 at most. */
    readonly schedules?: readonly {
      readonly name: string;
      readonly code: string;
      readonly since: string;
      readonly workspaces: number;
    }[];
  };
  /** `dropped` counts the entries that are lost, and that the log has not told of yet. */
  readonly log: StatePart & { readonly dropped: number };
  readonly numbers: StatePart & { readonly sending: boolean };
}
