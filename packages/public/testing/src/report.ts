// What a check of a capability tells (RFC 12, "Tables and types").
import type { LoadProblem, ResolveProblem } from "@unpublished/contracts";

export type ContractCode =
  "contract.broken_promise" | "contract.untested" | "contract.not_provided" | "contract.invalid_promises";

export interface ContractProblem {
  code: ContractCode;
  plugins: string[];
  message: string;
  where: string[];
  fix: string;
}

export type Problem = ContractProblem | LoadProblem | ResolveProblem;
export type Result = "passed" | "failed" | "untested";

export interface CapabilityReport {
  capability: string;
  result: Result;
  /** Without a version, it was not found. */
  provider: { plugin: string; version?: string; states?: string };
  declaredBy?: { package: string; version: string };
  promises: { name: string; since: string; state: "kept" | "broken" | "untested" | "not run" | "later" | "earlier" }[];
  operations: { name: string; since: string; state: "called" | "untested" | "not run" | "later" }[];
  used: { capability: string; plugin: string }[];
  /** Packages whose file of promises could not be read, sorted by name (rule 9). */
  passedOver: string[];
  problems: Problem[];
}
