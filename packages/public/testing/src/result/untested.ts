// What a check of a capability could not test, and why (RFC 12 rules 19 and 33).
import { safeText, safeValue } from "@unpublished/contracts";
import semver from "semver";
import { baseOf } from "../promises/promises.ts";
import type { ContractProblem } from "../report.ts";
import { applying, type Known } from "./applying.ts";

/** What was not tested although the promises ran. */
export interface Gaps {
  /** Each with what it did, such as "made no call". */
  readonly promises: readonly { readonly name: string; readonly did: string }[];
  readonly operations: readonly string[];
}

/** Why no code may run for this capability, or nothing (rule 19). */
export const untestable = (known: Known): ContractProblem | undefined =>
  describeUntested(known, { promises: [], operations: [] });

/** The one problem for all that is untested, or nothing. */
export function describeUntested(known: Known, { promises, operations }: Gaps): ContractProblem | undefined {
  const { declared } = known;
  const capability = safeText(known.capability);
  const provider = safeText(known.provider);
  if (declared === "nobody") {
    return {
      code: "contract.untested",
      plugins: [known.provider],
      message: `No package that counts for this run declares ${capability}, so nothing says what ${provider} has to do.`,
      where: [`${provider}: provides[${safeValue(known.capability)}]`],
      fix: "add the package that declares it to the package.json, or name it for this run.",
    };
  }
  if (declared === undefined || known.states === undefined) {
    return undefined;
  }
  const owner = safeText(declared.package);
  const states = safeText(known.states);
  const problem = (lines: readonly string[], fix: string): ContractProblem => ({
    code: "contract.untested",
    plugins: [declared.package],
    message: lines.join("\n"),
    where: [`${owner}: capability.manifest.json`],
    fix,
  });
  if (semver.gt(baseOf(known.states), baseOf(declared.version))) {
    const version = safeText(declared.version);
    const message = `${provider} states version ${states} of ${capability}, but ${owner} declares it only at ${version}.`;
    return problem([message], `update ${owner}.`);
  }
  const lines = [
    ...promises.map(({ name, did }) => `The promise ${safeText(name)} ${did}.`),
    ...operations.map((name) => `No promise called the operation ${safeText(name)}.`),
  ];
  if (applying(known).promises.every(({ state }) => state !== "applies")) {
    const none = `No promise of ${capability} applies to version ${states}, which ${provider} states.`;
    return problem([none, ...lines], `tell the author of ${owner}: write the missing promises for this version.`);
  }
  if (lines.length === 0) {
    return undefined;
  }
  const fixes = [
    ...(promises.length > 0 ? ["let each promise make a call and wait for the answers"] : []),
    ...(operations.length > 0 ? ["write a promise for each operation"] : []),
  ];
  return problem(
    [`Not everything that ${capability} promises was tested with ${provider}.`, ...lines],
    `tell the author of ${owner}: ${fixes.join(", and ")}.`,
  );
}
