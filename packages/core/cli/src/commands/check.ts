// `check`: says whether an app holds together, without starting it (RFC 26 rules 17 to 25).
import { safeText } from "@unpublished/contracts";
import { warningInWords } from "@unpublished/kernel";
import type { CliProblem } from "../answer.ts";
import { has, inChild, isProblems, isTexts } from "../child.ts";
import type { Command } from "../options.ts";

export type CheckResult = {
  /** The steps that could not run because of a problem. */
  notRun: string[];
  /** What nobody looked at, so that nobody takes it for right. */
  notChecked: string[];
  /** Each secret that nobody looked for, by its place in the settings. */
  notFollowed: string[];
  warnings: { [Name in keyof CliProblem]: Name extends "where" ? string[] : string }[];
};

const isResult = (value: unknown): value is CheckResult =>
  has(value, { notRun: isTexts, notChecked: isTexts, notFollowed: isTexts, warnings: isProblems });

/** What a program needs to run at all. No other variable reaches the code of the app. */
const variables = ["PATH", "HOME", "TMPDIR", "LANG"];

const inFull: Readonly<Record<string, string>> = { outside: "values from outside the app" };
const list = (names: readonly string[]) => names.map((name) => inFull[name] ?? safeText(name)).join(", ");

/** `patience`: after so many milliseconds, a check that does not end is ended. */
export const checkWithin = (patience: number): Command<CheckResult> => ({
  name: "check",
  about: [
    "Say whether the app holds together, without starting it",
    "It runs the code of the app and its plugins, so check only an app that you trust. It reads no value from outside",
    "the app, such as a variable, and connects to nothing.",
  ],
  options: {},
  run: ({ folder }) =>
    inChild({
      ...{ module: new URL("./check-in-child.js", import.meta.url), folder, patience, isResult },
      environment: Object.fromEntries(variables.map((name) => [name, process.env[name]])),
    }),
  inWords: ({ notRun, notChecked, notFollowed, warnings }, ok) => [
    ...(ok ? ["The app holds together."] : []),
    ...(notRun.length === 0 ? [] : [`Not run, because of the problems: ${list(notRun)}`]),
    `Not checked: ${list(notChecked)}`,
    ...(notFollowed.length === 0 ? [] : [`Secrets that nobody looked for: ${list(notFollowed)}`]),
    ...warnings.map((warning) => warningInWords(warning).trimEnd()),
  ],
});

export const check = checkWithin(60_000);
