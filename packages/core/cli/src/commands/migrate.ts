// `migrate plan` and `migrate finish`, which read nothing from outside and ask no database, and `migrate expand`. Only for a migration with
// code, the first two run code of the app. `migrate contract` has its own file.
import type { Settings } from "@unpublished/contracts";
import {
  type Answers,
  type ChangeRef,
  changesOfForms,
  describeCode,
  type FormChange,
  findOpen,
  finishMigration,
  type History,
  lateUniqueIn,
  type Migration,
  planMigration,
} from "@unpublished/database";
import { quoted, warningInWords } from "@unpublished/kernel";
import { expandApp, readModel } from "@unpublished/runtime";
import { asProblem, failed, type Shown, shown } from "../answer.ts";
import { changeInWords, costs, withoutFill } from "../changes.ts";
import { readAnswers } from "../given-answers.ts";
import { finishedOf, type ProgramBetween, runAt, warningTo } from "../migrations.ts";
import { writeNames } from "../names-for-typescript.ts";
import type { Command } from "../options.ts";
import { targetOfApp } from "../target.ts";
import { lookAtPlannedCode, showCode } from "./migration-code.ts";

const safe = [
  "It reads nothing from outside and connects to nothing. Only if the migration has code of its own, it runs code: that of the",
  "migration in a process that can open no file and no connection, and that of the app and its plugins, to look who may read",
  "the new fields. So use it with code only in an app that you trust.",
];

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
  /** What this version of the framework does with its own tables in a database that is older. No file has it. */
  framework?: FormChange[];
  needed: Needed;
  /** What the code of the migration works out, such as "customer.fullName from first, last". Only with code. */
  workedOut?: string[];
  /** Only if `--code` has written the beginning of it. */
  code?: string;
  warnings: Shown[];
};

const yesFor = ({ change, collection, field, part }: ChangeRef) => ({
  change,
  collection: { owner: collection.owner, id: collection.id },
  ...(field !== undefined && { field: { owner: field.owner, id: field.id } }),
  ...(part !== undefined && { part }),
});

const neededIn = ({ changes, adopted }: Migration): Needed => ({
  confirm: changes.filter(({ loss, confirmed }) => loss && confirmed !== true).map(yesFor),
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

/** Whoever contracts it cannot go back to an older version. */
const frameworkInWords = ({ form, version, change, cost, part }: FormChange) =>
  `  form ${form} (version ${version}): ${change}: ${costs[cost]}${part === "contract" ? ", with contract, and there is no way back" : ""}`;

export const migratePlan: Command<Planned> = {
  name: "migrate plan",
  about: [
    "Show what changes since the last migration, and write it to migrations/next.json",
    "It also writes the names of the collections for TypeScript, to .types.",
    ...safe,
  ],
  options: {
    answers: { type: "string", help: "A JSON file with a yes for each loss, and fill values" },
    code: { type: "string", help: "Begin code in migrations/next.ts that works out the new fields of this collection" },
  },
  async run({ folder, options: { answers: path, code }, agrees }) {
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
    const looked = await lookAtPlannedCode(folder, migration, typeof code === "string" ? code : undefined);
    if ("problems" in looked) {
      return failed(looked.problems);
    }
    const ofCode = "workedOut" in looked ? await showCode(folder, looked.workedOut) : { workedOut: [], warnings: [] };
    const framework = changesOfForms();
    const result: Planned = {
      file: migration === undefined ? null : "migrations/next.json",
      changes: migration?.changes.map((change) => changeInWords(migration, change)) ?? [],
      ...(framework.length > 0 && { framework: [...framework] }),
      needed: migration === undefined ? { confirm: [], adopt: [] } : neededIn(migration),
      warnings: [
        ...[...warnings.map(asProblem), ...(migration === undefined ? [] : withoutFill(migration))].map(shown),
        ...unwritten,
        ...("open" in looked ? looked.open.map(asProblem).map(shown) : []),
        ...ofCode.warnings,
      ],
      ...(ofCode.workedOut.length > 0 && { workedOut: ofCode.workedOut }),
      ...("begun" in looked && { code: looked.begun }),
    };
    const open = migration === undefined ? [] : findOpen(migration);
    return open.length > 0 ? failed(open, result) : { ok: true, result, problems: [] };
  },
  inWords: ({ file, changes, framework = [], needed, workedOut = [], code, warnings }) => [
    ...(file === null ? ["Nothing changed, so there is no plan."] : [`Planned in ${file}:`]),
    ...changes.map((change) => `  ${change}`),
    ...(framework.length === 0 ? [] : ["The framework changes its own tables in a database of an older version:"]),
    ...framework.map(frameworkInWords),
    ...(code === undefined ? [] : [`Begun in ${code}. Fill it in, and plan again.`]),
    ...worksOut(workedOut),
    ...warnings.map((warning) => warningInWords(warning).trimEnd()),
    ...(needed.confirm.length + needed.adopt.length === 0
      ? []
      : [`To say yes to all of it, the file for --answers holds: ${JSON.stringify(needed)}`]),
  ],
};

const worksOut = (workedOut: readonly string[]) =>
  workedOut.length === 0
    ? []
    : [
        "The code of the migration works through every record while expanding, and works out:",
        ...workedOut.map((one) => `  ${one}`),
      ];

type Finished = {
  /** Absent if there was no plan, and only code was corrected. */
  file?: string;
  corrected?: string[];
  workedOut?: string[];
  needed?: Pick<Needed, "confirm">;
  warnings?: Shown[];
};

/** Asks one question for each yes, if nothing else is missing. */
async function finishAsking(
  finish: (confirm: readonly ChangeRef[]) => ReturnType<typeof finishMigration>,
  confirm: readonly ChangeRef[],
  agrees: (question: string) => Promise<boolean>,
) {
  const first = await finish(confirm);
  if (first.ok || first.problems.some(({ change }) => change === undefined)) {
    return first;
  }
  const agreed: ChangeRef[] = [];
  for (const { message, change } of first.problems) {
    if (change !== undefined && (await agrees(message))) {
      agreed.push(change);
    }
  }
  return agreed.length === 0 ? first : finish([...confirm, ...agreed]);
}

export const migrateFinish: Command<Finished> = {
  name: "migrate finish",
  about: [
    "Close the planned migration, so that it can be brought to a database",
    "It also writes down the code of a finished migration anew that somebody has corrected.",
    ...safe,
  ],
  options: {
    name: { type: "string", help: "A short name, such as add-priority. Not needed if only code was corrected" },
    answers: { type: "string", help: "A JSON file with a yes for what the code takes from personal fields" },
  },
  async run({ folder, options: { name, answers: path }, agrees }) {
    const given = typeof path === "string" ? await readAnswers(path) : { ok: true as const, answers: {} };
    if (!given.ok) {
      return failed([given.problem]);
    }
    const finish = (confirm: readonly ChangeRef[]) =>
      finishMigration(folder, { confirm, ...(typeof name === "string" && { slug: name }) }, describeCode);
    try {
      const finished = await finishAsking(finish, given.answers.confirm ?? [], agrees);
      if (!finished.ok) {
        const needed = finished.problems.flatMap(({ change }) => (change === undefined ? [] : [yesFor(change)]));
        return failed(finished.problems, needed.length === 0 ? undefined : { needed: { confirm: needed } });
      }
      const { file, corrected, workedOut = [] } = finished;
      const result: Finished = {
        ...(file !== undefined && { file }),
        ...(corrected !== undefined && { corrected: [...corrected] }),
        ...(workedOut.length > 0 && (await showCode(folder, workedOut))),
      };
      return { ok: true, result, problems: [] };
    } catch (error) {
      if (!(error instanceof RangeError)) {
        throw error;
      }
      const fix = 'write such a name, for example "--name=add-priority".';
      const code = name === undefined ? "cli.missing_value" : "cli.invalid_value";
      return failed([{ code, where: ["command line: --name"], message: error.message, fix }]);
    }
  },
  inWords: ({ file, corrected = [], workedOut = [], needed, warnings = [] }) => [
    ...(corrected.length === 0 ? [] : [`Written anew for the corrected code: ${corrected.join(", ")}. Commit it.`]),
    ...(file === undefined ? [] : [`Finished: ${file}. Commit it${workedOut.length > 0 ? ", and its code" : ""}.`]),
    ...worksOut(workedOut),
    ...warnings.map((warning) => warningInWords(warning).trimEnd()),
    ...(needed === undefined ? [] : [`To say yes, the file for --answers holds: ${JSON.stringify(needed)}`]),
  ],
};

type Expanded = {
  /** From the folder of the app. */
  done: string[];
  /** What was done to the tables of the framework, if anything was. */
  framework?: FormChange[];
  /** Whether the database counts as one for production. `null` if none was asked. */
  production: boolean | null;
  /** Only if the control database has another name than the one to which the list of workspaces went. */
  renamed?: { before: string; now: string };
  /** For each collection whose records the code of a migration worked out. */
  workedOut?: WorkedOutResult[];
} & ProgramBetween;

/** With the account for migrations, if there is one. Then that of the app gets its rights. */
/** How it went for the records that the code of a migration worked out. */
type WorkedOutResult = {
  collection: string;
  value: number;
  empty: number;
  nothing: number;
  kept: number;
};
const countInWords = ({ collection, value, empty, nothing, kept }: WorkedOutResult): string =>
  `Worked out for ${collection}: ${value} got a value, ${empty} are empty now, ${nothing} had nothing to read, ${kept} kept what was entered.`;

const expandAt = (core: Settings, history: History, warning: ReturnType<typeof warningTo>) =>
  runAt(core, history, warning.run(expandApp));

export const migrateExpand: Command<Expanded> = {
  name: "migrate expand",
  usesDatabase: true,
  about: [
    "Bring the finished migrations to the database, and give the account of the app its rights",
    "The code of a migration runs in a process that reaches no file, no network and no password. No other code of the app or a",
    "plugin runs. It sends the password of the database to the host that the app names, so expand only an app that you trust.",
    "It removes no data.",
  ],
  options: {},
  async run({ folder, warn }) {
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
    const warning = warningTo({ warn });
    const outcome = await expandAt(connection.core, past.history, warning);
    if (!outcome.ok) {
      return failed(outcome.problems);
    }
    const done = outcome.done.map((name) => `migrations/${name}.json`);
    const renamed = outcome.renamed && { renamed: { ...outcome.renamed } };
    const own = changesOfForms(outcome.framework ?? []).filter(({ part }) => part === "expand");
    const framework = own.length > 0 && { framework: own };
    const workedOut = outcome.workedOut && { workedOut: outcome.workedOut.map((one) => ({ ...one })) };
    const production = read.target.mode.mode === "production";
    const result = { done, production, ...framework, ...workedOut, ...renamed, ...warning.between };
    return { ok: true, result, problems: [] };
  },
  inWords: ({ done, framework = [], workedOut = [], production }) => [
    ...(framework.length === 0 ? [] : ["The framework brought its own tables along:"]),
    ...framework.map(frameworkInWords),
    ...(production === null
      ? ["The app has no migration, so no database was asked."]
      : done.length === 0
        ? [
            framework.length === 0
              ? "Nothing to do: the database has every finished migration."
              : "The app has nothing new.",
          ]
        : ["Brought to the database:", ...done.map((file) => `  ${file}`)]),
    ...workedOut.map(countInWords),
    ...(production ? ["This database counts as production."] : []),
  ],
  note: ({ renamed }) =>
    renamed &&
    `The list of workspaces went to the control database ${quoted(renamed.before)}, and this one is called ${quoted(renamed.now)}. ` +
      "If it was renamed, all is well. If it is a copy, it has the accounts and passwords of the day on which it was made.",
};
