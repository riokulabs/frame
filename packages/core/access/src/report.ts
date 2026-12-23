// Notes what is wrong in one export of `access/`, and keeps every secret out of it (RFC 11 rule 44).
import { safeText, someText } from "@unpublished/contracts";
import type { AccessProblem } from "./make-access.ts";

export interface Report {
  (place: string, message: string, fix: string): void;
  /** Has to get each value as it is, before a text about it is made. */
  saw(value: unknown): void;
}

export const secretText = "The text of the problem is left out, because it contains a secret.";
const takeOut = "take the secret out of this file. Then the problem is shown.";

/** For a finished problem, whose names are all short enough to stand in it whole. */
export const withoutSecret = (problem: AccessProblem, holdsSecret: (text: string) => boolean): AccessProblem =>
  [problem.message, problem.fix].some(holdsSecret) ? { ...problem, message: secretText, fix: takeOut } : problem;

/** `at` is the place of what is read, and `file` the one that is shown when `at` would hold a secret. Once a secret was seen in it, one problem without a text stands for all. */
export function reporting(
  problems: AccessProblem[],
  at: string,
  {
    file,
    holdsSecret,
    code = "access.invalid_rule",
  }: {
    readonly file: string;
    readonly holdsSecret: (text: string) => boolean;
    readonly code?: AccessProblem["code"];
  },
): Report {
  let hasSecret = false;
  let isTold = false;
  const report = (place: string, message: string, fix: string) => {
    if (!hasSecret) {
      problems.push({ code, message, where: [place === "" ? at : `${at}: ${place}`], fix });
    } else if (!isTold) {
      isTold = true;
      problems.push({ code, message: secretText, where: [safeText(file)], fix: takeOut });
    }
  };
  const saw = (value: unknown) => {
    hasSecret ||= someText(value, holdsSecret);
  };
  return Object.assign(report, { saw });
}
