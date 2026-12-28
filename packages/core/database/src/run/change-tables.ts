// Changes tables that hold records, while the release before goes on (RFC 19 rules 2, 5 to 9, 12, 23, 28 and 58).
import type { Model } from "@unpublished/schema";
import type { Engine } from "../connect/connect.ts";
import { type Migration, type MigrationProblem, storedNames, tooLargeWith } from "../plan/plan.ts";
import { quoted, type Table } from "../tables/tables.ts";
import { DatabaseError } from "../transaction/transaction.ts";
import { type CodeCount, type LeftRecords, leftProblem, workOutRecords } from "./by-code/by-code.ts";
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
import { type About, byCodeColumn, type Step, stepsOf } from "./steps.ts";
import { storedTables } from "./stored-tables.ts";
import { refuseGivenOutTwice, takeAll } from "./taken.ts";

const stop = (problem: MigrationProblem) => new RunStopped(problem);

/** `later` are those of `finished` that were not expanded to the end. */
export async function expandLater(
  means: Omit<Run, "lines" | "names"> & { readonly work: RecordWork | undefined },
  finished: Finished,
  later: Finished,
): Promise<readonly CodeCount[]> {
  const { lease, engine, give, signal, waits, makesKey, work } = means;
  const counts: CodeCount[] = [];
  const read = () =>
    lease.hold(async (query) => ({ lines: await readJournal(query), names: await namesOnServer(query, engine) }));
  const { lines } = await read();
  // Both look at all of them, before the first step of the first one.
  refuseTooLarge(finished, later, lines);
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
    const left: LeftRecords[] = [];
    const tasks = steps.map((step) =>
      step.kind === "work-out" && work !== undefined
        ? codeTask({ engine, work, one, table: step.table, collection: step.collection }, step.name, {
            before: beforeOf(finished, one),
            onCount: (count, more) => {
              counts.push(count);
              left.push(...(more === undefined ? [] : [more]));
            },
          })
        : taskOf(run, step, work, one),
    );
    // What comes behind the code can count with the values that it works out.
    const last = steps.findLastIndex(({ kind }) => kind === "work-out") + 1;
    await carryOut(run, one, "expand", tasks.slice(0, last));
    if (left.length > 0) {
      throw stop(leftProblem(one, left));
    }
    await carryOut(run, one, "expand", tasks.slice(last));
    const { code } = one.migration;
    const ended = [`${codeMark}${code?.hash}`, "end"].slice(code === undefined ? 1 : 0);
    await writeAs(
      run,
      ended.map((name) => lineOf(one, "expand", name)),
    );
  }
  return counts;
}

type CodeAbout = Parameters<typeof workOutRecords>[0];
/** Code that was corrected works out all of it anew. So what the code before it did counts no more, also if that one comes back. */
const codeTask = (
  about: Omit<CodeAbout, "before" | "onCount">,
  name: string,
  more: Pick<CodeAbout, "before" | "onCount">,
): LongTask => ({
  ...{ name, walk: workOutRecords({ ...about, ...more }) },
  replaces: (step) => step.startsWith("work-out ") && step.split(" ").at(-1) !== name.split(" ").at(-1),
});

/** The journal keeps under this which code has worked out the records. */
const codeMark = "code ";
export const hasRunCode = (lines: Run["lines"], { migration }: Finished[number]): boolean =>
  startedInAny(lines, migration).some((step) => step.startsWith(codeMark));
const startedInAny = (lines: Run["lines"], migration: Migration): readonly string[] => [
  ...startedIn(lines, migration, "expand"),
];

/**
 * Code that was corrected after it had worked out all records: nobody would work them out again. A database that was made
 * without running the code has none in its journal, and takes each.
 */
export function refuseOtherCode(lines: Run["lines"], finished: Finished): void {
  for (const { name, migration } of finished) {
    const ran = startedInAny(lines, migration).find((step) => step.startsWith(codeMark));
    const isOver = startedIn(lines, migration, "contract").has("end");
    if (ran !== undefined && !isOver && ran !== `${codeMark}${migration.code?.hash}`) {
      throw stop({
        code: "migration.changed",
        message: `The code of the migration ${name} is another one than the one that worked out the records here.`,
        where: [{ file: `migrations/${name}.ts` }],
        fix: "Bring back the code that ran. To correct what it worked out, fill the field with an action of the app.",
      });
    }
  }
}

/** Rule 28. What a migration removes stays until it is contracted, and then stands beside what later ones add. */
function refuseTooLarge(finished: Finished, later: Finished, lines: Run["lines"]): void {
  const contracted = new Set(
    lines.filter(({ part, step }) => part === "contract" && step === "end").map(({ migration }) => migration),
  );
  const names = storedNames({ finished });
  // The one before the first that is not contracted: its columns are all still there.
  const oldest = finished.findIndex(({ migration }) => !contracted.has(hashOf(migration)));
  const first = Math.max(0, oldest - 1);
  for (const one of later) {
    const before = finished.slice(first, finished.indexOf(one)).map(({ migration }) => migration);
    const [problem] = tooLargeWith(before, one.migration.model, names);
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

function beforeOf(finished: Finished, one: Finished[number]): Finished[number] {
  const before = finished[finished.indexOf(one) - 1];
  if (before === undefined) {
    throw new Error("The first migration has nothing before it, so the first run makes its tables.");
  }
  return before;
}

function tablesOfStored(engine: Engine, finished: Finished, { migration }: Finished[number], core: Model) {
  const made = storedTables(engine, migration, core, storedNames({ finished }));
  return made.ok ? made.tables : [];
}

/** Of both parts. */
export function allStepsOf(engine: Engine, finished: Finished, one: Finished[number]) {
  const file = `migrations/${one.name}.json`;
  const steps = stepsOf(engine, beforeOf(finished, one).migration, one.migration, storedNames({ finished }));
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
    if (step.kind === "sql" || (isWithRecords(step) && canFill)) {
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
type RecordStep = Extract<Step, { kind: "fill" | "take" | "work-out" }>;
type ExpandStep = SqlStep | RecordStep;
const isWithRecords = (step: Step): step is RecordStep =>
  step.kind === "fill" || step.kind === "take" || step.kind === "work-out";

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
      // Another migration that is not contracted can have added the one for the code. No app can have such a name.
      if (
        about?.does === "add-column" &&
        about.name !== byCodeColumn &&
        (await hasKey(query, engine, "column", about.table.name, about.name))
      ) {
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
  if (work === undefined || step.kind === "work-out") {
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
        if (about !== undefined && !(await isMissing(query, engine, about))) {
          return;
        }
        for (const statement of sql) {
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

/** Whether the step still has something to do: a run that was killed can have done it. */
async function isMissing(
  query: Query,
  engine: Engine,
  about: Exclude<About, { does: "make-table" }>,
): Promise<boolean> {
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
