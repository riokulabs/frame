// Changes tables that hold records, while the release before goes on (RFC 19 rules 2, 5 to 9, 12, 23, 28 and 58).
import type { Model } from "@unpublished/schema";
import type { Engine } from "../connect/connect.ts";
import { type MigrationProblem, storedNames, tooLargeWith } from "../plan/plan.ts";
import { quoted, type Table } from "../tables/tables.ts";
import { DatabaseError } from "../transaction/transaction.ts";
import {
  carryOut,
  type Finished,
  hashOf,
  type LongTask,
  lineOf,
  makeTable,
  type Run,
  refuseMade,
  startedIn,
  type Task,
  takeTurn,
  type Walk,
  writeAs,
} from "./carry-out.ts";
import { fillRecords, type RecordWork } from "./fill.ts";
import { addKey } from "./foreign-key.ts";
import { hasKey, isInvalid, namesOnServer, type Query, readJournal } from "./journal.ts";
import { RunStopped } from "./lease.ts";
import { forServer, tooWideOnServer } from "./room.ts";
import { type About, type Step, stepsOf } from "./steps.ts";
import { storedTables } from "./stored-tables.ts";
import { refuseGivenOutTwice, takeAll } from "./taken.ts";

const stop = (problem: MigrationProblem) => new RunStopped(problem);

/** `later` are those of `finished` that were not expanded to the end. */
export async function expandLater(
  means: Omit<Run, "lines" | "names"> & { readonly work: RecordWork | undefined },
  finished: Finished,
  later: Finished,
): Promise<void> {
  const { lease, engine, give, signal, waits, makesKey, work } = means;
  const read = () =>
    lease.hold(async (query) => ({ lines: await readJournal(query), names: await namesOnServer(query, engine) }));
  const { lines } = await read();
  // All of these look at each of them, before the first step of the first one.
  const first = firstStanding(finished, lines);
  refuseTooLarge(finished, later, first);
  if (engine === "mariadb") {
    await lease.hold((query) => refuseTooWide(query, finished, later, first));
  }
  const all = later.map((one) => ({ one, steps: stepsFor(engine, finished, one, work !== undefined) }));
  for (const { one, steps } of all) {
    signal?.throwIfAborted();
    const run: Run = { lease, engine, give, signal, waits, makesKey, ...(await read()) };
    refuseMade(await madeByOthers(run, one, steps));
    if (!startedIn(run.lines, one.migration, "expand").has("begin")) {
      // Before the first line in the journal, so that a refusal changes nothing.
      const count = { name: "find-given-out", isQuiet: true };
      const turn: Parameters<Walk>[0] = (ask) => takeTurn(run, count, ask);
      await refuseGivenOutTwice(turn, engine, work, one, tablesBefore(engine, finished, one));
    }
    await writeAs(run, [lineOf(one, "expand", "begin")]);
    await carryOut(
      run,
      one,
      "expand",
      steps.map((step) => taskOf(run, step, work, one)),
    );
    await writeAs(run, [lineOf(one, "expand", "end")]);
  }
}

/** The place of the one before the first that is not contracted: its columns are all still there. */
function firstStanding(finished: Finished, lines: Run["lines"]): number {
  const contracted = new Set(
    lines.filter(({ part, step }) => part === "contract" && step === "end").map(({ migration }) => migration),
  );
  return Math.max(0, finished.findIndex(({ migration }) => !contracted.has(hashOf(migration))) - 1);
}

async function refuseTooWide(query: Query, finished: Finished, later: Finished, first: number): Promise<void> {
  for (const one of later) {
    const problem = await tooWideOnServer(query, finished, one, finished.slice(first, finished.indexOf(one)));
    if (problem !== undefined) {
      throw stop(problem);
    }
  }
}

/** Rule 28. What a migration removes stays until it is contracted, and then stands beside what later ones add. */
function refuseTooLarge(finished: Finished, later: Finished, first: number): void {
  const names = storedNames({ finished });
  for (const one of later) {
    const before = finished.slice(first, finished.indexOf(one)).map(({ migration }) => migration);
    const [problem] = tooLargeWith(before, one.migration.model, names.after?.(one.migration) ?? names);
    if (problem !== undefined) {
      throw stop({
        ...problem,
        where: [{ file: `migrations/${one.name}.json` }, ...problem.where],
        fix: "Contract the earlier migrations first. Or remove now, and add in a later migration.",
      });
    }
  }
}

/** Those that are there before its first step, also what is hidden: a plugin can come back with this migration. */
function tablesBefore(engine: Engine, finished: Finished, one: Finished[number]): readonly Table[] {
  const before = finished[finished.indexOf(one) - 1];
  return before === undefined ? [] : tablesOfStored(engine, finished, before, one.migration.model);
}
/** Those that are there once it was expanded. */
export const tablesAfter = (engine: Engine, finished: Finished, one: Finished[number]): readonly Table[] =>
  tablesOfStored(engine, finished, one, one.migration.model);

function tablesOfStored(engine: Engine, finished: Finished, { migration }: Finished[number], core: Model) {
  const made = storedTables(engine, migration, core, storedNames({ finished }));
  return made.ok ? made.tables : [];
}

/** Of both parts. */
export function allStepsOf(engine: Engine, finished: Finished, one: Finished[number]) {
  const file = `migrations/${one.name}.json`;
  const before = finished[finished.indexOf(one) - 1];
  if (before === undefined) {
    throw new Error("The first migration has nothing before it, so the first run makes its tables.");
  }
  const steps = stepsOf(engine, before.migration, one.migration, storedNames({ finished }));
  if (!steps.ok) {
    // Planning refuses these too, so only a file from another version of the framework comes here.
    const [first] = steps.problems;
    throw stop({
      ...{
        code: "migration.invalid_file",
        where: [{ file }, ...(first?.where ?? [])],
        fix: first?.fix ?? "Plan again.",
      },
      message: first?.message ?? "This model has no tables.",
    });
  }
  return steps;
}

function stepsFor(engine: Engine, finished: Finished, one: Finished[number], canFill: boolean): readonly ExpandStep[] {
  return allStepsOf(engine, finished, one).expand.map((step) => {
    if (step.kind === "sql" || ((step.kind === "fill" || step.kind === "take") && canFill)) {
      return step;
    }
    throw cannotFill(one, step);
  });
}

export const cannotFill = ({ name }: Finished[number], step: Step) =>
  stop({
    code: "migration.unsupported_change",
    message: "Nothing was given to this run that can change the records that are there, and this step does.",
    where: [{ file: `migrations/${name}.json` }, { place: step.name }],
    fix: "Run the migration with the command of the app.",
  });

/** Of a step that goes over records, in both parts. */
export const walkOf = (
  run: Pick<Run, "engine" | "waits">,
  step: Extract<Step, { kind: "fill" | "take" }>,
  work: RecordWork,
  one: Finished[number],
): Walk =>
  step.kind === "fill" ? fillRecords(run.engine, step, work, one.migration.model) : takeAll(run, step, work, one);

export type SqlStep = Extract<Step, { kind: "sql" }>;
type ExpandStep = Extract<Step, { kind: "sql" | "fill" | "take" }>;

/**
 * The tables and columns that a step would add, that are there, and that no run began (rule 23). An index only if it is
 * invalid: ours would be dropped, and one that somebody else is building is not ours.
 */
async function madeByOthers({ lease, engine, lines, names }: Run, one: Finished[number], steps: readonly ExpandStep[]) {
  const started = startedIn(lines, one.migration, "expand");
  return lease.hold(async (query) => {
    const made: string[] = [];
    for (const step of steps.filter(({ name }) => !started.has(name))) {
      if (step.kind !== "sql") {
        continue;
      }
      const { name, about } = step;
      if (about?.does === "make-table" && names.has(about.table.name)) {
        made.push(`table ${about.table.name}`);
      }
      if (about?.does === "add-column" && (await hasKey(query, engine, "column", about.table.name, about.name))) {
        made.push(name.replace("add-", ""));
      }
      if (about?.does === "add-index" && (await isInvalid(query, engine, about.table.name, about.key.name))) {
        made.push(name.replace("add-", ""));
      }
    }
    return made;
  });
}

function taskOf(run: Run, step: ExpandStep, work: RecordWork | undefined, one: Finished[number]): Task | LongTask {
  if (step.kind === "sql") {
    return changeOf(run, step);
  }
  if (work === undefined) {
    throw new Error("A run without `work` refuses a fill value before its first step.");
  }
  return { name: step.name, walk: walkOf(run, step, work, one) };
}

export const changeOf = ({ engine, give, makesKey }: Run, { name, sql, about }: SqlStep): Task => ({
  name,
  // PostgreSQL builds and drops an index while others write. Only its constraint takes the table for itself.
  isQuiet:
    engine === "postgres" && (about?.does === "add-index" || about?.does === "drop-index") && about.key.kind === "ix",
  run: (query, closeAfter) =>
    unlessTooSlow(name, async () => {
      if (about?.does === "make-table") {
        await makeTable(query, { engine, give, makesKey }, about.table);
      } else if (about?.does === "add-foreign-key") {
        await addKey({ query, closeAfter }, engine, about, sql);
      } else {
        if (about?.does === "add-index") {
          await dropInvalid(query, engine, about);
        }
        if (about !== undefined && isAsked(about) && !(await isMissing(query, engine, about))) {
          return;
        }
        for (const statement of await forServer(query, engine, { sql, about })) {
          await query(statement, []);
        }
      }
    }),
});

/** One that a run began and could not end (rule 22). Any other was refused before the first step. */
export async function dropInvalid(query: Query, engine: Engine, { table, key }: Extract<About, { key: unknown }>) {
  if (await isInvalid(query, engine, table.name, key.name)) {
    await query(`DROP INDEX CONCURRENTLY ${quoted(engine, key.name)}`, []);
  }
}

type Asked = Exclude<About, { does: "make-table" | "widen" | "allow-empty" }>;
/** `forServer` looks at the column itself, and to allow it to be empty can be done twice. */
const isAsked = (about: About): about is Asked => about.does !== "widen" && about.does !== "allow-empty";

/** Whether the step still has something to do: a run that was killed can have done it. */
async function isMissing(query: Query, engine: Engine, about: Asked): Promise<boolean> {
  const [kind, name] =
    "name" in about
      ? ([about.does === "require" ? "required" : "column", about.name] as const)
      : ([about.does === "drop-foreign-key" ? "fk" : "ix", about.key.name] as const);
  return (await hasKey(query, engine, kind, about.table.name, name)) === about.does.startsWith("drop-");
}

/** What MariaDB says when it cannot do a step in the way that the step names. */
const notInThisWay: ReadonlySet<unknown> = new Set([1845, 1846]);

/** Does a step, and says it in our words if the server could do it only in a way that holds everybody up. */
export async function unlessTooSlow<T>(step: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw error instanceof DatabaseError && notInThisWay.has(error.cause?.code) ? tooSlow(step) : error;
  }
}

const tooSlow = (step: string) =>
  stop({
    code: "migration.too_slow",
    message: `The server could do the step "${step}" only by holding everybody up. So it did nothing.`,
    where: [{ place: step }],
    fix: "Look if somebody changed this table by hand. If not, report it: this is a fault of the framework.",
  });
