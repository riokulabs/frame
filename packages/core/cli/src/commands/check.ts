// `check`: says whether an app holds together, without starting it (RFC 26 rules 17 to 25).
import { safeText } from "@unpublished/contracts";
import { warningInWords } from "@unpublished/kernel";
import type { CliProblem } from "../answer.ts";
import { forAppCode, has, inChild, isProblems, isTexts } from "../child.ts";
import type { Command } from "../options.ts";

export type CheckResult = {
  /** The steps that could not run because of a problem. */
  notRun: string[];
  /** What nobody looked at, so that nobody takes it for right. */
  notChecked: string[];
  /** Each secret that nobody looked for, by its place in the settings. */
  notFollowed: string[];
  /** Work at fixed times, each with its next three times in its zone, such as "2026-12-27 08:00". */
  schedules: { name: string; zone: string; next: string[] }[];
  warnings: { [Name in keyof CliProblem]: Name extends "where" ? string[] : string }[];
};

const isText = (value: unknown) => typeof value === "string";
const isSchedules = (value: unknown) =>
  Array.isArray(value) && value.every((one) => has(one, { name: isText, zone: isText, next: isTexts }));

const isResult = (value: unknown): value is CheckResult =>
  has(value, {
    notRun: isTexts,
    notChecked: isTexts,
    notFollowed: isTexts,
    schedules: isSchedules,
    warnings: isProblems,
  });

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
      environment: forAppCode(),
    }),
  inWords: ({ notRun, notChecked, notFollowed, schedules, warnings }, ok) => [
    ...(ok ? ["The app holds together."] : []),
    ...(notRun.length === 0 ? [] : [`Not run, because of the problems: ${list(notRun)}`]),
    `Not checked: ${list(notChecked)}`,
    ...(notFollowed.length === 0 ? [] : [`Secrets that nobody looked for: ${list(notFollowed)}`]),
    ...schedules.map(({ name, zone, next }) => `${safeText(name)} runs next at ${next.join(", ")} (${safeText(zone)})`),
    ...warnings.map((warning) => warningInWords(warning).trimEnd()),
  ],
});

export const check = checkWithin(60_000);
