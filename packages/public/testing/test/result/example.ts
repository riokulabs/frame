// A capability and a provider, and what a check of the two can come to, for the tests beside this file.
import type { ContractProblem } from "../../src/report.ts";
import type { Attempt, Known } from "../../src/result/result.ts";

export const declared = {
  package: "@example/notify",
  version: "1.1.0",
  capability: "comm.notify",
  operations: [
    { name: "send", since: "1.0.0" },
    { name: "cancel", since: "1.1.0" },
  ],
  promises: [
    { name: "accent", since: "1.0.0" },
    { name: "answer", since: "1.0.0" },
    { name: "repeat", since: "1.1.0" },
  ],
  module: "./dist/promises.js",
};
export const known = { capability: "comm.notify", provider: "mail-a", states: "1.1.0", declared } satisfies Known;
export const at = (states: string): Known => ({ ...known, states });

export const sent = { operation: "send", answered: true };
export const canceled = { operation: "cancel", answered: true };
export const kept = (promise: string): Attempt => ({ promise, calls: [sent, canceled], problems: [] });
export const problem = (
  code: "contract.broken_promise" | "contract.invalid_promises",
  message: string,
): ContractProblem => ({
  ...{ code, plugins: ["mail-a"], message },
  ...{ where: ['mail-a: services["comm.notify"]'], fix: "correct mail-a, or choose another provider." },
});
export const broken = problem("contract.broken_promise", "mail-a breaks the promise accent of comm.notify.");
export const other = problem("contract.invalid_promises", "The promises of @example/notify throw.");
export const untested = (message: string, fix: string): ContractProblem => ({
  ...{ code: "contract.untested", plugins: ["@example/notify"], message },
  ...{ where: ["@example/notify: capability.manifest.json"], fix: `tell the author of @example/notify: ${fix}` },
});
