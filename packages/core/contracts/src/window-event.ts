// What an app in development tells the window: one JSON object on each line (RFC 54 rules 2 and 15, RFC 30 rule 7).

/** An error without its text (RFC 30 rule 11). */
export interface ShownError {
  readonly code?: string;
  /** What is wrong in a question of the code, such as `sort` or `where.and[0].field`. */
  readonly fields?: readonly string[];
  /** How many of these are not shown, because a part of them is no name that we know. */
  readonly leftOut?: number;
  /** Why a server that the code asked was not reached. It names neither the server nor its address. */
  readonly unreached?: "refused" | "unknown_name" | "no_way" | "no_answer" | "broken_off";
  readonly at: readonly string[] | "not known";
  readonly cause?: ShownError;
}

/** An entry of the log, but for `values`: here they can hold texts. */
export interface WindowEvent {
  /** In UTC. */
  readonly time: string;
  readonly level: "error" | "warn" | "info";
  readonly event: string;
  readonly release: string;
  readonly request?: string;
  readonly run?: string;
  readonly workspace?: string;
  readonly caller?: string;
  readonly action?: string;
  readonly job?: string;
  readonly plugin?: string;
  readonly route?: string;
  readonly error?: ShownError;
  readonly values?: Readonly<Record<string, string | number | boolean | readonly string[]>>;
  readonly leftOut?: number;
}
