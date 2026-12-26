// What the process with the rare values and the kit tell each other.
import type { AppProblem } from "@unpublished/runtime";
import type { TestReport } from "../run-report/run-report.ts";
import type { Written } from "./record.ts";

/** Names the variable with the `RareJob` of a process. */
export const rareVariable = "APP_TEST_RARE";

export interface RareJob {
  readonly folder: string;
  /** Absent: every collection. */
  readonly only?: readonly string[];
  /** Those that are over, or that ended a process before. */
  readonly skip: readonly string[];
}
export interface TriedField {
  readonly owner: string;
  /** Such as `ticket.title`. */
  readonly name: string;
  readonly collection: string;
  readonly isUnique: boolean;
}
export type RareTold =
  /** A collection. */
  | { readonly begins: string }
  | { readonly ends: string }
  | { readonly field: TriedField; readonly written: Written }
  | { readonly untested: TestReport["untested"][number] }
  /** The app cannot be opened. */
  | { readonly refused: readonly AppProblem[] }
  | { readonly over: true };
