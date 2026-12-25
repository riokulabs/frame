// Whether what one place gives for one setting can be used (RFC 10 rules 19 to 27).
import { isAbsolute } from "node:path";
import { shownSteps } from "../shown.ts";
import type { Setting } from "./check-statement.ts";
import { checkValue, isReference, type ValueSetting } from "./check-value.ts";
import type { SettingsProblem } from "./problem.ts";

/** What the plugin gets, or for a secret where it is to be found. */
export type Chosen = { value: unknown } | { reference: string; where: string };

export interface KnownPlugin {
  /** The name of its package. */
  name: string;
  key: string;
  properties: Readonly<Record<string, Setting>>;
  required: readonly string[];
}

/** One setting of one plugin. */
export interface Target {
  plugin: KnownPlugin;
  setting: string;
}

export type Checked = { ok: true; chosen: Chosen } | { ok: false; problems: SettingsProblem[] };

export const isSecretReference = (value: unknown): value is string =>
  typeof value === "string" &&
  (/^env:[A-Za-z_][A-Za-z0-9_]*$/.test(value) || (value.startsWith("file:") && isAbsolute(value.slice(5))));

/** The same as `checkGiven`, for a place that belongs to one computer. A check of the app would not see it (rule 52). */
export function checkOfComputer(target: Target, value: unknown, where: string, hint?: string): Checked {
  const { plugin, setting } = target;
  if (plugin.properties[setting]?.onlyInConfig !== true) {
    return checkGiven(target, value, where, hint);
  }
  const problem: SettingsProblem = {
    code: "settings.invalid_value",
    plugins: [plugin.name],
    message: `"${setting}" of ${plugin.key} is the same on every computer, so it cannot stand here.`,
    where: [where],
    fix: `take it out, and write it in app.config.json: settings${shownSteps([plugin.key, setting])}.`,
  };
  return { ok: false, problems: [problem] };
}

/** Checks `value` as JSON gives it. `where` is its place, and `hint` is added to what is allowed. */
export function checkGiven({ plugin, setting }: Target, value: unknown, where: string, hint = ""): Checked {
  const stated = plugin.properties[setting] as Setting;
  const problem = (place: string, message: string, fix: string): SettingsProblem => ({
    code: "settings.invalid_value",
    plugins: [plugin.name],
    message: `"${setting}" of ${plugin.key} ${message}`,
    where: [place],
    fix,
  });
  if (stated.secret === true) {
    if (isSecretReference(value)) {
      return { ok: true, chosen: { reference: value, where } };
    }
    const message = "is a secret, and what stands here does not say where to find it.";
    const fix = 'write "env:" and the name of a variable, or "file:" and a full path.';
    return { ok: false, problems: [problem(where, message, fix)] };
  }
  const misfits = checkValue(stated as ValueSetting, value);
  if (misfits.length === 0) {
    return { ok: true, chosen: { value } };
  }
  const problems = misfits.map(({ item, allowed }) => {
    const wrong = item === undefined ? value : (value as unknown[])[item];
    const place = item === undefined ? where : `${where}[${item}]`;
    const subject = item === undefined ? "" : "has an entry that ";
    // Its text would be taken for a secret (rule 23).
    return isReference(wrong)
      ? problem(place, `${subject}starts with "env:" or "file:", but it is no secret.`, "write the value itself.")
      : problem(place, `${subject}does not fit.`, `write ${allowed}${hint}.`);
  });
  // By the place as it is written, so [10] stands before [2] (rule 40).
  return { ok: false, problems: problems.sort((a, b) => ((a.where[0] ?? "") < (b.where[0] ?? "") ? -1 : 1)) };
}
