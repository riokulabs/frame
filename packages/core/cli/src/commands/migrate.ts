// `migrate plan` and `migrate finish` (RFC 26 rules 1, 8, 49 and 50, RFC 18), which read nothing from outside and ask no
// database, and `migrate expand` (rules 28 and 48, RFC 19). None of them runs code of the app.
import type { Settings } from "@unpublished/contracts";
import {
  type Answers,
  checkHistory,
  findOpen,
  finishMigration,
  type History,
  lateUniqueIn,
  lateUniqueSince,
  type Migration,
  planMigration,
  readHistory,
} from "@unpublished/database";
import { quoted, warningInWords } from "@unpublished/kernel";
import { addressOf, expandApp, readModel } from "@unpublished/runtime";
import { asProblem, failed, type Shown, shown } from "../answer.ts";
import { changeInWords, withoutFill } from "../changes.ts";
import { databaseProblem } from "../database-problem.ts";
import { readAnswers } from "../given-answers.ts";
import { writeNames } from "../names-for-typescript.ts";
import type { Command } from "../options.ts";
import { targetOfApp } from "../target.ts";

const safe = "It runs no code of the app or a plugin, reads nothing from outside, and connects to nothing.";

/** What is missing, in the form of a file for `--answers`. */
type Needed = {
  confirm: { change: string; collection: Id; field?: Id; part?: string }[];
  adopt: { key: string; to: string }[];
};
type Id = { owner: string; id: string };
type Planned = {
  /** From the folder of the app. `null` if nothing changed. */
  file: string | null;
  changes: string[];
  needed: Needed;
  warnings: Shown[];
};

const neededIn = ({ changes, adopted }: Migration): Needed => ({
  confirm: changes
    .filter(({ loss, confirmed }) => loss && confirmed !== true)
    .map(({ change, collection, field, part }) => ({
      ...{ change, collection },
      ...(field === undefined ? {} : { field }),
      ...(part === undefined ? {} : { part }),
    })),
  adopt: adopted.filter(({ confirmed }) => confirmed !== true).map(({ key, to }) => ({ key, to })),
});

/** The yeses of the person, one question for each loss and each other package. In the order of `findOpen`. */
async function askedFor(migration: Migration, agrees: (question: string) => Promise<boolean>): Promise<Answers> {
  const { confirm, adopt } = neededIn(migration);
  const questions = findOpen(migration);
  const said: boolean[] = [];
  for (const { message } of questions.slice(0, confirm.length + adopt.length)) {
    said.push(await agrees(message));
  }
  return {
    confirm: confirm.filter((_, at) => said[at]) as NonNullable<Answers["confirm"]>,
    adopt: adopt.filter((_, at) => said[confirm.length + at]),
  };
}

export const migratePlan: Command<Planned> = {
  name: "migrate plan",
  about: [
    "Show what changes since the last migration, and write it to migrations/next.json",
    "It also writes the names of the collections for TypeScript, to .types.",
    safe,
  ],
  options: { answers: { type: "string", help: "A JSON file with a yes for each loss, and fill values" } },
  async run({ folder, options: { answers: path }, agrees }) {
    const given = typeof path === "string" ? await readAnswers(path) : { ok: true as const, answers: {} };
    if (!given.ok) {
      return failed([given.problem]);
    }
    const read = await readModel(folder);
    if (!read.ok) {
      return failed(read.problems);
    }
    const { model, packages, warnings } = read.value;
    const late = await lateUniqueIn(folder, model, packages);
    if (late.length > 0) {
      return failed(late);
    }
    const unwritten = await writeNames(folder);
    let planned = await planMigration(folder, model, packages, given.answers);
    if (planned.ok && planned.migration !== undefined) {
      const said = await askedFor(planned.migration, agrees);
      if ([...(said.confirm ?? []), ...(said.adopt ?? [])].length > 0) {
        planned = await planMigration(folder, model, packages, said); // The plan has kept the other answers.
      }
    }
    if (!planned.ok) {
      return failed(planned.problems);
    }
    const { migration } = planned;
    const result: Planned = {
      file: migration === undefined ? null : "migrations/next.json",
      changes: migration?.changes.map((change) => changeInWords(migration, change)) ?? [],
      needed: migration === undefined ? { confirm: [], adopt: [] } : neededIn(migration),
      warnings: [
        ...[...warnings.map(asProblem), ...(migration === undefined ? [] : withoutFill(migration))].map(shown),
        ...unwritten,
      ],
    };
    const open = migration === undefined ? [] : findOpen(migration);
    return open.length > 0 ? failed(open, result) : { ok: true, result, problems: [] };
  },
  inWords: ({ file, changes, needed, warnings }) => [
    ...(file === null ? ["Nothing changed, so there is no plan."] : [`Planned in ${file}:`]),
    ...changes.map((change) => `  ${change}`),
    ...warnings.map((warning) => warningInWords(warning).trimEnd()),
    ...(needed.confirm.length + needed.adopt.length === 0
      ? []
      : [`To say yes to all of it, the file for --answers holds: ${JSON.stringify(needed)}`]),
  ],
};

export const migrateFinish: Command<{ file: string }> = {
  name: "migrate finish",
  about: ["Close the planned migration, so that it can be brought to a database", safe],
  options: { name: { type: "string", needed: true, help: "A short name, such as add-priority" } },
  async run({ folder, options: { name } }) {
    try {
      const finished = await finishMigration(folder, { slug: String(name) });
      return finished.ok ? { ok: true, result: { file: finished.file }, problems: [] } : failed(finished.problems);
    } catch (error) {
      if (!(error instanceof RangeError)) {
        throw error;
      }
      const fix = 'write such a name, for example "--name=add-priority".';
      return failed([{ code: "cli.invalid_value", where: ["command line: --name"], message: error.message, fix }]);
    }
  },
  inWords: ({ file }) => [`Finished: ${file}. Commit it.`],
};

type Expanded = {
  /** From the folder of the app. */
  done: string[];
  /** Whether the database counts as one for production. `null` if none was asked. */
  production: boolean | null;
  /** Only if the control database has another name than the one to which the list of workspaces went. */
  renamed?: { before: string; now: string };
};

/** The finished migrations, or why there is something to do before this. */
async function finishedOf(folder: string) {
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

/** With the account for migrations, if there is one. Then that of the app gets its rights. */
async function expandAt(core: Settings, history: History) {
  const database = addressOf(core, true);
  if (database === undefined) {
    throw new TypeError("A setting of the database is missing, and nobody said so.");
  }
  const isOwn = ["databaseMigrationUser", "databaseMigrationPassword"].some((name) => core.get(name) !== undefined);
  try {
    const { controlName, ...records } = database;
    const many = controlName === undefined ? {} : { controlName };
    return await expandApp({ database: records, history, ...many, ...appAccount(core, database) });
  } catch (error) {
    return { ok: false as const, problems: [databaseProblem(error, isOwn ? "databaseMigration" : "database")] };
  }
}

export const migrateExpand: Command<Expanded> = {
  name: "migrate expand",
  about: [
    "Bring the finished migrations to the database, and give the account of the app its rights",
    "It runs no code of the app or a plugin, but it sends the password of the database to the host that the app names. So",
    "expand only an app that you trust. It removes no data.",
  ],
  options: {},
  async run({ folder }) {
    const past = await finishedOf(folder);
    if (!past.ok) {
      return failed(past.problems);
    }
    if (past.history.finished.length === 0) {
      return { ok: true, result: { done: [], production: null }, problems: [] };
    }
    const read = await targetOfApp(folder, { forMigrations: true });
    if (!read.ok) {
      return failed(read.problems);
    }
    const connection = await read.target.connect();
    if (!connection.ok) {
      return failed(connection.problems);
    }
    const outcome = await expandAt(connection.core, past.history);
    if (!outcome.ok) {
      return failed(outcome.problems);
    }
    const done = outcome.done.map((name) => `migrations/${name}.json`);
    const renamed = outcome.renamed && { renamed: { ...outcome.renamed } };
    const production = read.target.mode.mode === "production";
    return { ok: true, result: { done, production, ...renamed }, problems: [] };
  },
  inWords: ({ done, production }) => [
    ...(production === null
      ? ["The app has no migration, so no database was asked."]
      : done.length === 0
        ? ["Nothing to do: the database has every finished migration."]
        : ["Brought to the database:", ...done.map((file) => `  ${file}`)]),
    ...(production ? ["This database counts as production."] : []),
  ],
  note: ({ renamed }) =>
    renamed &&
    `The list of workspaces went to the control database ${quoted(renamed.before)}, and this one is called ${quoted(renamed.now)}. ` +
      "If it was renamed, all is well. If it is a copy, it has the accounts and passwords of the day on which it was made.",
};
