// A running app, and what goes wrong while it starts, runs and stops (RFC 11).

export type RunCode = "plugin.start_failed" | "plugin.stop_failed" | "server.stop_failed" | "app.uncaught_error";

export interface RunProblem {
  code: RunCode;
  /** The name of its package. */
  plugin?: string;
  message: string;
  where: string[];
  fix: string;
}

export interface AppRun {
  /** False when the app ends without having run. */
  running: Promise<boolean>;
  stop(): void;
  /** Stops the app because of an error that nobody caught. */
  fail(error: unknown): void;
  /** Every problem, in the order in which they happened. */
  ended: Promise<RunProblem[]>;
  /** For when something else ends the process: every problem until now, and one more for that. */
  endedFromOutside(): RunProblem[];
}
