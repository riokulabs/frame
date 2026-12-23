// The lock file of an app, and what can be wrong with it (RFC 15).
import type { LoadProblem } from "./app.ts";
import type { ResolveProblem } from "./resolution.ts";

export interface LockFile {
  format: 1;
  capabilities: Record<string, { provider: string; version: string; chosen: boolean }>;
  /** By the name of the package. */
  plugins: Record<string, { version: string | null; manifest: Record<string, unknown> }>;
}

export interface LockDifference {
  /** This one, or `plugin`. */
  capability?: string;
  plugin?: string;
  /** Empty for the whole capability or plugin. */
  place: string;
  kind: "new" | "gone" | "changed" | "order";
  /** Absent for "new" and "order". */
  recorded?: unknown;
  /** Absent for "gone" and "order". */
  found?: unknown;
  text: string;
}

export type LockCode = "app.lock_missing" | "app.lock_invalid" | "app.lock_mismatch" | "app.lock_not_written";

export interface LockProblem {
  code: LockCode;
  /** For `app.lock_mismatch`, each plugin with a difference. Otherwise none. */
  plugins: string[];
  /** For `app.lock_mismatch`. Otherwise none. */
  differences: LockDifference[];
  message: string;
  where: string[];
  fix: string;
}

export type LockOutcome =
  | { ok: true; written: boolean; before: "compared" | "missing" | "invalid"; differences: LockDifference[] }
  | { ok: false; problems: (LoadProblem | ResolveProblem | LockProblem)[] };
