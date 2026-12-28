// What a command answers: the same for a person and for a program (RFC 26 rules 6 to 11 and 16).
import type { Json } from "@unpublished/contracts";
import type { MigrationCode } from "@unpublished/database";
import { type FilePlace, inWords, placeText } from "@unpublished/kernel";
import { program } from "./program.ts";

export type CliCode =
  | "cli.unknown_command"
  | "cli.unknown_option"
  | "cli.invalid_value"
  | "cli.missing_value"
  | "cli.wrong_target"
  | "cli.production_target"
  | "cli.sign_in_required"
  | "cli.busy"
  | "cli.table_in_use"
  | "cli.folder_not_empty"
  | "cli.file_exists"
  | "cli.not_ignored"
  | "cli.no_app"
  | "cli.foreign_folder"
  | "cli.internal_error";

export interface CliProblem {
  readonly code: string;
  readonly where: readonly string[];
  readonly message: string;
  readonly fix: string;
}

export interface CliAnswer<Result extends Json = Json> {
  readonly ok: boolean;
  readonly result: Result | null;
  readonly problems: readonly CliProblem[];
}

/** Every other code, also each one of the packages below, ends with 1. */
const exitCodes: Partial<Record<string, number>> = {
  "cli.unknown_command": 2,
  "cli.unknown_option": 2,
  "cli.invalid_value": 2,
  "cli.wrong_target": 2,
  "cli.no_app": 2,
  "cli.foreign_folder": 2,
  "cli.missing_value": 3,
  "cli.sign_in_required": 3,
  "migration.confirm_loss": 3,
  "migration.confirm_package": 3,
} satisfies Partial<Record<CliCode | MigrationCode, number>>;

/** Which command does what the fix asks for. The packages below know no command, so they cannot say it. */
const nextCommands: Partial<Record<string, string>> = {
  "app.lock_missing": "resolve",
  "app.lock_mismatch": "resolve",
  "migration.confirm_loss": "migrate plan --answers <file>",
  "migration.confirm_package": "migrate plan --answers <file>",
  "migration.missing": "migrate plan",
  "migration.not_applied": "migrate expand",
  "migration.unfinished": "migrate finish",
  "migration.wrong_start": "migrate plan",
};

/** A problem as the packages below give it. */
type Given = Omit<CliProblem, "where"> & {
  readonly where: readonly (string | FilePlace)[];
  /** Only for what the code of a migration does: that yes is taken when it is finished. */
  readonly change?: unknown;
};

export function fixOf({ code, fix, change }: Pick<Given, "code" | "fix" | "change">): string {
  const next = change === undefined ? nextCommands[code] : "migrate finish --answers <file>";
  return next === undefined ? fix : `${fix} The command: "${program} ${next}".`;
}

export const asProblem = ({ code, where, message, fix, change }: Given): CliProblem => ({
  code,
  where: where.map(placeText),
  message,
  fix: fixOf({ code, fix, change }),
});

/** A problem as a part of a result, such as a warning. */
export type Shown = { code: string; where: string[]; message: string; fix: string };
export const shown = ({ where, ...others }: CliProblem): Shown => ({ ...others, where: [...where] });

/** `result` is for a command that could not do all of it. */
export const failed = <Result extends Json = never>(
  problems: readonly Given[],
  result: Result | null = null,
): CliAnswer<Result> => ({ ok: false, result, problems: problems.map(asProblem) });

/** The code of a problem can come from the code of an app, so it may be `constructor`. */
export function exitCodeOf({ ok, problems }: CliAnswer): number {
  const code = problems[0]?.code ?? "";
  return ok ? 0 : ((Object.hasOwn(exitCodes, code) ? exitCodes[code] : undefined) ?? 1);
}

/** One object and a line feed. All but plain letters are written as codes, so no terminal takes one for a command. */
export const asJson = ({ ok, result, problems }: CliAnswer): string =>
  `${JSON.stringify({ ok, result, problems }).replace(/[^ -~]/g, (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`)}\n`;

/** `lines` say in words what `result` holds. */
export const asText = ({ problems }: CliAnswer, lines: readonly string[]): string =>
  [...lines.map((line) => `${line}\n`), ...problems.map(inWords)].join("");
