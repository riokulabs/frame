// What the process of one world and the kit tell each other (RFC 33 rules 37 to 39).
import type { AppProblem } from "@unpublished/runtime";
import type { Side } from "../inputs/inputs.ts";
import type { Difference, TestReport } from "../run-report/run-report.ts";
import type { By, Changed } from "./requests.ts";

/** Names the variable with the `Job` of a process. */
export const jobVariable = "APP_TEST_LEAKS";

export interface Job {
  readonly folder: string;
  readonly tests: string;
  /** Who asks. The other one is there only in the full world. */
  readonly asker: Side;
  /** Actions that ended a process before, or had no answer. */
  readonly skipped: readonly string[];
  /** Only the answers are asked for once more. What changed in the rows is known from the first run. */
  readonly isAgain?: true;
  /** For one request. */
  readonly limitMs: number;
  /** The file for what the process tells. */
  readonly out: string;
  /** The file that the full world wrote. With it, this is the empty one, and asks the same. */
  readonly script?: string;
}

/** One request of the asker. */
export interface Step {
  readonly owner: string;
  readonly action: string;
  readonly by: By;
  readonly way: string;
  /** Its input was made of the settings that are required alone. */
  readonly needed?: true;
  readonly relation?: string;
  /** Absent: no input could be made. */
  readonly sent?: Changed;
}
/** `answer` is that of the action, or why there was no input. */
export interface Asked {
  readonly step: Step;
  readonly answer: unknown;
  /** What this changed in the rows of the other workspace. */
  readonly changed: readonly string[];
}
export type Told =
  | { readonly asked: Asked }
  | { readonly untested: TestReport["untested"][number] }
  | { readonly tried: { readonly action: string } | { readonly collection: string } }
  | { readonly samples: readonly Difference[] }
  /** How many the app brings. Nobody calls them, because no program can guess what a route needs. */
  | { readonly routes: number }
  | { readonly refused: { readonly error: string; readonly problems: readonly AppProblem[] } }
  | { readonly over: true };

/** By this, the same request is found in another run. */
export const nameOf = ({ action, by, way, needed }: Step): string => JSON.stringify([action, by, way, needed]);
