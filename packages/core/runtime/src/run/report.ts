// What a running app says, in words: its problems, and that it is running (RFC 11 rules 31 and 35, RFC 54).
import {
  type EntryProblem,
  type LoadProblem,
  type RunProblem,
  safeText,
  type TelemetryWarning,
} from "@unpublished/contracts";
import type { ListenProblem } from "@unpublished/http";
import { inWords, placeText, waitingInWords, warningInWords } from "@unpublished/kernel";
import type { TelemetryProblem } from "../observe/observe.ts";
import type { CloseProblem } from "../open/open.ts";
import type { AppProblem, PreparedApp, TypesProblem } from "../prepare/prepare.ts";
import type { ProcessesProblem } from "../processes/processes.ts";
import type { KeyWarning } from "./app-key.ts";
import type { OpenProblem } from "./open.ts";
import type { ReleaseWarning } from "./release.ts";

/** What to do about a problem, in place of its own `fix`. */
export type FixOf = (problem: { readonly code: string; readonly fix: string }) => string;

const ownFix: FixOf = ({ fix }) => fix;

export type Warning = LoadProblem | KeyWarning | TypesProblem | ReleaseWarning | EntryProblem | TelemetryWarning;
/** Why an app does not start or stop. */
export type LifeProblem =
  AppProblem | OpenProblem | RunProblem | ListenProblem | CloseProblem | ProcessesProblem | TelemetryProblem;

/** The warnings stand last, beside the problems that one of them may explain. */
export const reportInWords = (
  problems: readonly LifeProblem[],
  warnings: readonly Warning[] = [],
  fixOf: FixOf = ownFix,
): string =>
  [...problems.map((problem) => inWords({ ...problem, fix: fixOf(problem) })), ...warnings.map(warningInWords)].join(
    "",
  );

/** Why the app waits (RFC 20 rule 40). */
export const whyItWaits = (problem: Parameters<typeof waitingInWords>[0], fixOf: FixOf = ownFix): string =>
  waitingInWords({ ...problem, fix: fixOf(problem) });

/** In development, with where it answers and how long the start took. */
export function runningInWords(app: string, at?: { readonly address: string; readonly milliseconds: number }): string {
  const more = at && ` at ${safeText(at.address)}, after ${(at.milliseconds / 1000).toFixed(1)} seconds`;
  return `${safeText(app)} is running${more ?? ""}\n`;
}

export function restingInWords(hooks: PreparedApp["resting"]): string {
  const lines = hooks.map(({ id, on }) => {
    const why =
      on === undefined
        ? "rests, because the app does not have the plugin that it is about"
        : `on ${safeText(on)} rests, because the app has no plugin ${safeText(on.split(".", 1).join())}`;
    return `The hook ${id} ${why}.\n`;
  });
  return lines.join("");
}

/** A mail that is not sent, because the app is in development. */
export interface ShownMail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

export const mailInWords = ({ to, subject, text }: ShownMail): string =>
  `Mail to ${safeText(to)}: ${safeText(subject)}\n${text
    .split("\n")
    .map((line) => `  ${safeText(line)}\n`)
    .join("")}`;

/** For the event of a problem, a warning or the reason why the app waits. */
export const problemEntry = (
  { code, message, where, fix }: Parameters<typeof waitingInWords>[0],
  fixOf: FixOf = ownFix,
) => ({
  values: { where: where.map(placeText), message, fix: fixOf({ code, fix }) },
  about: { error: { code, at: "not known" as const } },
});
