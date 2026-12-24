// Notes what is wrong in one export of `access/`, and keeps every secret out of it (RFC 11 rule 44).
import { safeText, someText } from "@unpublished/contracts";
import type { AccessProblem } from "./make-access.ts";

export interface Report {
  (place: string, message: string, fix: string): void;
  /** Has to get each value as it is, before a text about it is made. */
  saw(value: unknown): void;
  /** For a name that is only suggested. */
  mayShow(name: string): boolean;
  /** Without them, nobody knows whether the text of an error holds one. */
  readonly areSecretsRead: boolean;
}

export const secretText = "The text of the problem is left out, because it contains a secret.";
const takeOut = "take the secret out of this file. Then the problem is shown.";

/** Whoever gets a mistake in a plugin is mostly not its author, and cannot correct it. */
export const toAuthor = (fix: string): string => `if the plugin is yours, ${fix} Otherwise tell its author.`;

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
    isOfPlugin = false,
    areSecretsRead = true,
  }: {
    readonly file: string;
    readonly holdsSecret: (text: string) => boolean;
    readonly code?: AccessProblem["code"];
    /** Only the author of the plugin can correct it. */
    readonly isOfPlugin?: boolean;
    readonly areSecretsRead?: boolean | undefined;
  },
): Report {
  let hasSecret = false;
  let isTold = false;
  const report = (place: string, message: string, fix: string) => {
    if (!hasSecret) {
      problems.push({
        code,
        message,
        where: [place === "" ? at : `${at}: ${place}`],
        fix: isOfPlugin ? toAuthor(fix) : fix,
      });
    } else if (!isTold) {
      isTold = true;
      problems.push({ code, message: secretText, where: [safeText(file)], fix: takeOut });
    }
  };
  const saw = (value: unknown) => {
    hasSecret ||= someText(value, holdsSecret);
  };
  return Object.assign(report, { saw, mayShow: (name: string) => !holdsSecret(name), areSecretsRead });
}

/** For a function that the check calls and that throws. */
export function reportThrown(report: Report, place: string, error: unknown): void {
  if (!report.areSecretsRead) {
    const leftOut = "Its text is left out, because the secrets of the app are not read.";
    const see = "start the app to see it. Then: correct the function.";
    report(place, `This function throws an error. ${leftOut}`, see);
    return;
  }
  const text = textOf(error);
  report.saw(text);
  report(place, `This function throws an error: ${safeText(text)}`, "correct the function.");
}

function textOf(error: unknown): string {
  try {
    return String(error instanceof Error ? error.message : error);
  } catch {
    return "one that cannot be shown.";
  }
}
