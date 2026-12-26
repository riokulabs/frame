// What the process with the rare values and the kit tell each other.
import type { AppProblem } from "@unpublished/runtime";
import type { Written } from "./record.ts";

/** Names the variable with the `RareJob` of a process. */
export const rareVariable = "APP_TEST_RARE";

export interface RareJob {
  readonly folder: string;
  /** Fields, such as `ticket.title`. Absent: every one. */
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
  | { readonly open: true }
  | { readonly begins: TriedField }
  | { readonly written: Written }
  | { readonly untested: string }
  /** The field that began before. */
  | { readonly ends: true }
  /** The app cannot be opened. */
  | { readonly refused: readonly AppProblem[] }
  | { readonly over: true };
