// `migrate plan` and `migrate finish` (RFC 26 rules 1, 8, 49 and 50, RFC 18). They run no code of the app, read nothing
// from outside and ask no database.
import { type Answers, findOpen, finishMigration, type Migration, planMigration } from "@unpublished/database";
import { warningInWords } from "@unpublished/kernel";
import { readModel } from "@unpublished/runtime";
import { asProblem, type CliProblem, failed } from "../answer.ts";
import { changeInWords, withoutFill } from "../changes.ts";
import { readAnswers } from "../given-answers.ts";
import type { Command } from "../options.ts";

const safe = "It runs no code of the app or a plugin, reads nothing from outside, and connects to nothing.";

type Shown = { code: string; where: string[]; message: string; fix: string };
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

const shown = ({ where, ...others }: CliProblem): Shown => ({ ...others, where: [...where] });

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
  about: ["Show what changes since the last migration, and write it to migrations/next.json", safe],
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
      warnings: [...warnings.map(asProblem), ...(migration === undefined ? [] : withoutFill(migration))].map(shown),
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
