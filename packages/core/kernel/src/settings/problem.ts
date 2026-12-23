// What can be wrong with the settings of an app (RFC 10, "Errors").
import type { LoadProblem } from "@unpublished/contracts";

export type SettingsCode =
  | "settings.file_not_loaded"
  | "settings.unknown"
  | "settings.invalid_value"
  | "settings.missing"
  | "settings.secret_missing";

export type SettingsProblem = Omit<LoadProblem, "code"> & { code: LoadProblem["code"] | SettingsCode };

/** The fix for a name that nobody knows. */
export const takeOut = (suggestion: string | undefined): string =>
  suggestion === undefined ? "take it out." : `write "${suggestion}", or take it out.`;

/** What the configuration chooses for every computer. */
const choices: readonly string[] = ["plugins", "providers"];

/** The problem if one computer tries to choose the plugins or the providers of the app (S-012.2). */
export const choiceProblem = (name: string, where: string): SettingsProblem | undefined =>
  choices.includes(name)
    ? {
        code: "settings.unknown",
        plugins: [],
        message: `The ${name} of an app are the same on every computer, so they cannot be chosen here.`,
        where: [where],
        fix: `take it out, and choose them under "${name}" in app.config.json.`,
      }
    : undefined;
