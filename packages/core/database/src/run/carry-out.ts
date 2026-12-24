// Does the steps of a run one after another, and writes each into the journal (RFC 19 rules 18, 20, 21 and 23).
import type { Engine } from "../connect/connect.ts";
import type { History, Migration } from "../plan/plan.ts";
import { createIndex, createStatements, type Table, tokenKeyTable } from "../tables/tables.ts";
import { makeTokenKey } from "../tokens/tokens.ts";
import { DatabaseError } from "../transaction/transaction.ts";
import { finishLine, hasKey, type Line, namesOnServer, type Query, type readJournal, writeLines } from "./journal.ts";
import { type Lease, RunStopped } from "./lease.ts";
import type { Give } from "./rights.ts";

export type Finished = History["finished"];
type Part = Line["part"];

export interface Run {
  readonly lease: Lease;
  readonly engine: Engine;
  /** What the app may do in each table. */
  readonly give: Give;
  /** What stood in the journal, and which names were taken, when this was read. */
  readonly lines: Awaited<ReturnType<typeof readJournal>>;
  readonly names: ReadonlySet<string>;
  /** Aborted: the step that runs is ended, and no other one begins (rule 30). */
  readonly signal: AbortSignal | undefined;
}

export interface Task {
  /** The journal keeps it, so it stays the same in every version of the framework. */
  readonly name: string;
  /** Looks what is there, and does what is missing. After `closeAfter`, nobody else gets this connection. */
  readonly run: (query: Query, closeAfter: () => void) => Promise<void>;
}

export const hashOf = ({ hash }: Migration) => hash ?? "";
export const lineOf = ({ name, migration }: Finished[number], part: Part, step: string): Line => ({
  ...{ migration: hashOf(migration), part, step, name },
});
const stepsIn = (lines: Run["lines"], migration: Migration, part: Part) =>
  lines.filter((line) => line.migration === hashOf(migration) && line.part === part);
export const startedIn = (lines: Run["lines"], migration: Migration, part: Part): ReadonlySet<string> =>
  new Set(stepsIn(lines, migration, part).map(({ step }) => step));

/** All in one statement, as begun and finished. */
export const writeAs = ({ lease, engine }: Run, lines: readonly Line[]) =>
  lease.hold((query) => writeLines(query, engine, lines, true));

/** One that is finished does not run again. Throws the reason of the signal, as a call of the database does. */
export async function carryOut(run: Run, one: Finished[number], part: Part, tasks: readonly Task[]): Promise<void> {
  const { lease, engine, signal } = run;
  const lines = stepsIn(run.lines, one.migration, part);
  const ended = new Set(lines.filter(({ isFinished }) => isFinished).map(({ step }) => step));
  for (const task of tasks.filter(({ name }) => !ended.has(name))) {
    signal?.throwIfAborted();
    const line = lineOf(one, part, task.name);
    const attempt = () =>
      lease.hold(async (query, closeAfter) => {
        await writeLines(query, engine, [line], false);
        await task.run(query, closeAfter);
        await finishLine(query, engine, line);
      });
    // A run that slept finds its connection closed. It takes a new one, and looks again what is there (rule 18).
    await attempt().catch((error) => {
      if (error instanceof DatabaseError && error.code === "database.unavailable") {
        return attempt();
      }
      throw error;
    });
  }
}

/** Rule 23. `made` are places such as `table ticket`, which are there, and which no run began. */
export function refuseMade(made: readonly string[]): void {
  if (made.length > 0) {
    throw new RunStopped({
      code: "migration.unknown_table",
      message: `This database has something that no migration made: ${made.join(", ")}.`,
      where: made.map((place) => ({ place })),
      fix: "Rename it, or what needs its name in your schema. If this is the database of another program, use an empty one.",
    });
  }
}

/** With its ordinary indexes, the rights of the app and the key for tokens. Its foreign keys come after all tables. */
export async function makeTable(query: Query, { engine, give }: Pick<Run, "engine" | "give">, table: Table) {
  const alone = { ...table, keys: table.keys.filter(({ kind }) => kind === "pk" || kind === "uq") };
  if (!(await namesOnServer(query, engine)).has(table.name)) {
    for (const statement of createStatements(engine, [alone])) {
      await query(statement, []);
    }
  }
  for (const key of table.keys.filter(({ kind }) => kind === "ix")) {
    if (!(await hasKey(query, engine, "ix", table.name, key.name))) {
      await query(createIndex(engine, table, key), []);
    }
  }
  if (table.name === tokenKeyTable) {
    await makeTokenKey(query, engine);
  }
  await give(query, [table.name]);
}
