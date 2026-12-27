// What the commands that bring migrations to a database have in common: the finished files of the app, and with which accounts.
import { type Settings, secondsOf } from "@unpublished/contracts";
import { checkHistory, type History, lateUniqueSince, type MigrationProblem, readHistory } from "@unpublished/database";
import { addressOf, type expandApp, readModel } from "@unpublished/runtime";
import { asProblem, type CliProblem } from "./answer.ts";
import { databaseProblem } from "./database-problem.ts";
import type { CommandCall } from "./options.ts";

/** The finished migrations, or why there is something to do before this. */
export async function finishedOf(folder: string) {
  const read = await readModel(folder);
  if (!read.ok) {
    return read;
  }
  const { model, packages } = read.value;
  const missing = await checkHistory(folder, model, packages);
  if (missing.length > 0) {
    return { ok: false as const, problems: missing };
  }
  const past = await readHistory(folder);
  const problems = past.ok ? lateUniqueSince(past.history, model) : [];
  return problems.length > 0 ? { ok: false as const, problems } : past;
}

/**
 * The account of the app, if it is another one than `runs`. On MariaDB the host belongs to the name: with one that is set,
 * nobody can say from the names alone that both are the same.
 */
function appAccount(core: Settings, { engine, user: runs }: { readonly engine: string; readonly user: string }) {
  const user = core.get<string>("databaseUser");
  const host = engine === "mariadb" ? core.get<string | undefined>("databaseAppHost") : undefined;
  if (host !== undefined) {
    return { app: { user, host } };
  }
  return user === runs ? {} : { app: { user } };
}

type RunOptions = Parameters<typeof expandApp>[0];
type Failed = { readonly ok: false; readonly problems: readonly (MigrationProblem | CliProblem)[] };

/** For the result of a command, because with `--json` nobody hears the warning. */
export type ProgramBetween = {
  /** Only if a program such as PgBouncer stands before the database. */
  programBetween?: true;
};
/** `run` says to a person what the run warns of, and `between` keeps it for the result. */
export function warningTo({ warn }: Pick<CommandCall, "warn">) {
  const between: ProgramBetween = {};
  return {
    between,
    run:
      <T>(work: (options: RunOptions) => Promise<T>) =>
      (options: RunOptions): Promise<T> =>
        work({
          ...options,
          onWarning(warning) {
            between.programBetween = true;
            warn(asProblem(warning));
          },
        }),
  };
}

/** Runs `work` with the account for migrations, if there is one, and says what is wrong if the database cannot be used. */
export async function runAt<T>(
  core: Settings,
  history: History,
  work: (options: RunOptions) => Promise<T>,
): Promise<T | Failed> {
  const database = addressOf(core, true);
  if (database === undefined) {
    throw new TypeError("A setting of the database is missing, and nobody said so.");
  }
  const isOwn = ["databaseMigrationUser", "databaseMigrationPassword"].some((name) => core.get(name) !== undefined);
  try {
    const { controlName, ...records } = database;
    const many = controlName === undefined ? {} : { controlName };
    const historyDays = (secondsOf(core.get<string>("keepHistory")) ?? Number.POSITIVE_INFINITY) / 86_400;
    return await work({ database: records, history, historyDays, ...many, ...appAccount(core, database) });
  } catch (error) {
    return { ok: false, problems: [databaseProblem(error, isOwn ? "databaseMigration" : "database")] };
  }
}
