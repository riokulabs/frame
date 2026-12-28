// Does the steps of a run one after another, and writes each into the journal (RFC 19 rules 18, 20, 21 and 23).
import { setTimeout as sleep } from "node:timers/promises";
import type { Engine } from "../connect/connect.ts";
import type { History, Migration } from "../plan/plan.ts";
import { createIndex, createStatements, partForLater, type Table, tokenKeyTable } from "../tables/tables.ts";
import { makeKeyBesideRecords } from "../tokens/tokens.ts";
import { DatabaseError, isConflict } from "../transaction/transaction.ts";
import {
  dropLine,
  finishLine,
  hasKey,
  type Line,
  namesOnServer,
  type Query,
  type readJournal,
  writeLines,
} from "./journal.ts";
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
  readonly waits: Waits;
  /** Whether the first key for tokens stands here. With many companies it stands in the control database. */
  readonly makesKey: boolean;
}

/** How long a step waits for a table that somebody else holds (rules 24 and 25). A test makes them shorter. */
export interface Waits {
  /** Everybody else who comes to the table waits behind the step. MariaDB takes whole seconds, and 1 at least. */
  readonly lockMs: number;
  /** For a step that keeps nobody waiting. */
  readonly quietMs: number;
  /** How long it leaves the table to the others before each further try. */
  readonly pausesMs: readonly number[];
  /** How long `contract` watches a process that says nothing, before it counts as gone. */
  readonly silentMs: number;
}
/** 20 tries, with a pause of 2 seconds that doubles up to 30. */
export const usualWaits: Waits = {
  ...{ lockMs: 1000, quietMs: 240_000, silentMs: 60_000 },
  pausesMs: Array.from({ length: 19 }, (_, index) => Math.min(2000 * 2 ** index, 30_000)),
};

export interface Task {
  /** The journal keeps it, so it stays the same in every version of the framework. */
  readonly name: string;
  /** Others read and write the table meanwhile, so it waits longer, and is tried once (rule 25). */
  readonly isQuiet?: boolean;
  /** If somebody holds the table, the next run does it. */
  readonly isTriedOnce?: boolean;
  /** Looks what is there, and does what is missing. After `closeAfter`, nobody else gets this connection. */
  readonly run: (query: Query, closeAfter: () => void) => Promise<void>;
}
/** Asks for the lease before `work`, also when `work` sends nothing. */
type Turn = <T>(work: (query: Query) => Promise<T>) => Promise<T>;
/** A step in many small parts. Between two of them it keeps no connection. After the answer "unfinished", it runs again next time. */
export type Walk = (turn: Turn, signal: AbortSignal | undefined) => Promise<unknown>;
export type LongTask = Pick<Task, "name"> & {
  readonly walk: Walk;
  /** Steps that did the same in another way. They count as not done from the moment at which this one begins. */
  readonly replaces?: (step: string) => boolean;
};

/** What the journal knows of a migration of the app, or of a form of our own tables. */
export interface Carried {
  readonly name: string;
  readonly migration: Pick<Migration, "hash">;
}

export const hashOf = ({ hash }: Pick<Migration, "hash">) => hash ?? "";
export const lineOf = ({ name, migration }: Carried, part: Part, step: string): Line => ({
  ...{ migration: hashOf(migration), part, step, name },
});
const stepsIn = (lines: Run["lines"], migration: Carried["migration"], part: Part) =>
  lines.filter((line) => line.migration === hashOf(migration) && line.part === part);
export const startedIn = (lines: Run["lines"], migration: Migration, part: Part): ReadonlySet<string> =>
  new Set(stepsIn(lines, migration, part).map(({ step }) => step));

/** All in one statement, as begun and finished. */
export const writeAs = ({ lease, engine }: Run, lines: readonly Line[]) =>
  lease.hold((query) => writeLines(query, engine, lines, true));

/** One that is finished does not run again. Throws the reason of the signal, as a call of the database does. */
export async function carryOut(run: Run, one: Carried, part: Part, tasks: readonly (Task | LongTask)[]): Promise<void> {
  const { engine, signal } = run;
  const lines = stepsIn(run.lines, one.migration, part);
  const ended = new Set(lines.filter(({ isFinished }) => isFinished).map(({ step }) => step));
  for (const task of tasks.filter(({ name }) => !ended.has(name))) {
    signal?.throwIfAborted();
    const line = lineOf(one, part, task.name);
    const begin = (query: Query) => writeLines(query, engine, [line], false);
    const finish = (query: Query) => finishLine(query, engine, line);
    if ("walk" in task) {
      // It only reads, so it keeps nobody waiting.
      const turn: Turn = (work) => takeTurn(run, { name: task.name, isQuiet: true }, work);
      const replaced = lines.filter(({ step }) => task.replaces?.(step));
      await turn(async (query) => {
        for (const old of replaced) {
          await dropLine(query, engine, old);
        }
        await begin(query);
      });
      if ((await task.walk(turn, signal)) !== "unfinished") {
        await turn(finish);
      }
    } else {
      await takeTurn(run, task, async (query, closeAfter) => {
        await begin(query);
        await task.run(query, closeAfter);
        await finish(query);
      });
    }
  }
}

/** Waits for a table that somebody else holds as long as `waits` says, and lets the others go first in between. */
export function takeTurn<T>(
  { lease, engine, signal, waits }: Pick<Run, "lease" | "engine" | "signal" | "waits">,
  task: Omit<Task, "run">,
  work: (query: Query, closeAfter: () => void) => Promise<T>,
): Promise<T> {
  const attempt = () =>
    lease.hold(async (query, closeAfter) => {
      await query(waitAtMost[engine](task.isQuiet ? waits.quietMs : waits.lockMs), []);
      return work(query, closeAfter);
    });
  // A run that slept finds its connection closed. It takes a new one, and looks again what is there (rule 18).
  const again = () =>
    attempt().catch((error) => {
      if (error instanceof DatabaseError && error.code === "database.unavailable") {
        return attempt();
      }
      throw error;
    });
  return untilFree(again, task, waits, signal);
}

const waitAtMost = {
  postgres: (ms: number) => `SET lock_timeout = ${ms}`,
  mariadb: (ms: number) => {
    const seconds = Math.ceil(ms / 1000);
    return `SET SESSION lock_wait_timeout = ${seconds}, innodb_lock_wait_timeout = ${seconds}`;
  },
};

/** Tries a step again when somebody held its table. In between, it waits for nothing on the server. */
export async function untilFree<T>(
  attempt: () => Promise<T>,
  task: Omit<Task, "run">,
  waits: Waits,
  signal: AbortSignal | undefined,
): Promise<T> {
  const pauses = task.isQuiet || task.isTriedOnce ? [] : waits.pausesMs;
  for (let tries = 0; ; tries += 1) {
    const pauseMs = pauses[tries];
    try {
      return await attempt();
    } catch (error) {
      if (!isConflict(error)) {
        throw error;
      }
      if (pauseMs === undefined) {
        throw blocked(task.name);
      }
    }
    await sleep(pauseMs, undefined, { signal }).catch(() => signal?.throwIfAborted());
  }
}

const blocked = (step: string) =>
  new RunStopped({
    code: "migration.blocked",
    message: `The step "${step}" had to wait too long, because another transaction holds its table.`,
    where: [{ place: step }],
    fix: "Find the long transaction and end it. Then start again: the run goes on where it stopped.",
  });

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
export async function makeTable(
  query: Query,
  { engine, give, makesKey }: Pick<Run, "engine" | "give" | "makesKey">,
  table: Table,
) {
  const alone = { ...table, keys: table.keys.filter(({ kind }) => kind === "pk" || kind === "uq") };
  const [make = "", ...parts] = createStatements(engine, [alone]);
  const names = await namesOnServer(query, engine);
  if (!names.has(table.name)) {
    await query(make, []);
  }
  // A run that was killed in between leaves the table without its part for later.
  for (const part of names.has(partForLater(table.name)) ? [] : parts) {
    await query(part, []);
  }
  for (const key of table.keys.filter(({ kind }) => kind === "ix")) {
    if (!(await hasKey(query, engine, "ix", table.name, key.name))) {
      await query(createIndex(engine, table, key), []);
    }
  }
  if (makesKey && table.name === tokenKeyTable) {
    await makeKeyBesideRecords(query, engine);
  }
  await give(query, [table.name]);
}
