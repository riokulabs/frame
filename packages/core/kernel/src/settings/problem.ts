// What can be wrong with the settings of an app (RFC 10, "Errors").
import type { LoadProblem } from "@unpublished/contracts";

export type SettingsCode =
  "settings.file_not_loaded" | "settings.unknown" | "settings.invalid_value" | "settings.missing";

export type SettingsProblem = Omit<LoadProblem, "code"> & { code: LoadProblem["code"] | SettingsCode };

/** The fix for a name that nobody knows. */
export const takeOut = (suggestion: string | undefined): string =>
  suggestion === undefined ? "take it out." : `write "${suggestion}", or take it out.`;
