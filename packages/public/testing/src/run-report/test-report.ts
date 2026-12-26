// What a test of an app tells (RFC 33, "Tables and types").
import type { AppProblem } from "@unpublished/runtime";
import type { Result } from "../report.ts";

export type TestCode =
  | ("conformance.different" | "conformance.test_failed" | "conformance.no_answer" | "conformance.not_empty")
  | ("leak.found" | "leak.untested")
  | ("test.no_setup" | "test.unknown_role" | "test.invalid_samples" | "test.outside_call");

export interface TestProblem {
  readonly code: TestCode;
  readonly message: string;
  readonly where: readonly string[];
  readonly fix: string;
  /** What was compared, such as "Sorting" (rule 50). */
  readonly thing?: string;
}

export interface TestedSetup {
  /** What the server says that it is: postgres, mariadb or galera. */
  readonly name: string;
  readonly version?: string;
  readonly tried: boolean;
  /** Why it was not tried, or what is left on it. */
  readonly why?: string;
}

export interface TestReport {
  readonly test: "conformance" | "leaks";
  readonly result: Result;
  readonly setups: readonly TestedSetup[];
  readonly tried: {
    readonly collections: number;
    readonly relations: number;
    readonly actions: number;
    readonly requests: number;
  };
  readonly untested: readonly { readonly owner: string; readonly name: string; readonly why: string }[];
  /** Of the app, in the test for leaks. It says nothing about the result. Absent: the app has none. */
  readonly routesNotTried?: number;
  /**
   * How many tests of the author were not compared between the databases, or only `inPart`, for each reason. It says nothing
   * about the result. Absent: all were compared.
   */
  readonly testsNotCompared?: readonly { readonly tests: number; readonly inPart?: true; readonly why: string }[];
  readonly problems: readonly (TestProblem | AppProblem)[];
}
