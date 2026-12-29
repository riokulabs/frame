// Running a migration (RFC 19). This is what the rest of the package uses.
import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { type DatabaseOptions, type Engine, openPool, type Pool } from "../connect/connect.ts";
import { checkGiven, type History, type MigrationProblem, type Outcome } from "../plan/plan.ts";
import { quoted, tokenKeyTable } from "../tables/tables.ts";
import { DatabaseError } from "../transaction/transaction.ts";
import { type ControlList, listOf, refuseNotMoved, refuseOther, refuseUnknown } from "./before-run.ts";
import { type Finished, hashOf, makeTable, takeTurn, usualWaits, type Waits } from "./carry-out.ts";
import { expandLater } from "./change-tables.ts";
import { contractAll } from "./contract.ts";
import { type AgreedLoss, contractForms } from "./contract-forms.ts";
import { elsewhereIn, homeTable } from "./control.ts";
import { emptyingMonth } from "./empty-month.ts";
import type { RecordWork } from "./fill.ts";
import { createAll, tablesFor } from "./first-run.ts";
import { endForm, formProblem } from "./form.ts";
import { type Form, type KnownForms, ourForms } from "./forms.ts";
import { hintWorkspaces, tablesWithoutHint } from "./hint-workspaces.ts";
import {
  isChanging,
  journalTables,
  type Line,
  makeJournal,
  namesOnServer,
  onServer,
  type Query,
  readJournal,
} from "./journal.ts";
import { type Lease, RunStopped, takeLease } from "./lease.ts";
import { addingMonth, makeMonths } from "./months.ts";
import { oldMonths } from "./months-there.ts";
import { bringControl, claimControl, untilGone } from "./move.ts";
import { makeProcedure } from "./procedures.ts";
import { hasProgramBetween, programBetween } from "./program-between.ts";
import { removeIfEmpty } from "./remove-months.ts";
import { type AppAccount, type Give, nameOf, rightsFor, rightsIn, wrongAccount } from "./rights.ts";
import { expandControlForms, expandForms } from "./run-forms.ts";

export { describeCode } from "./by-code/by-code.ts";
export { clockOf, type DatabaseClock, newIdAt } from "./clock.ts";
export { whileCommandRuns, whileCounted } from "./command-process.ts";
export type { ConnectionsFound } from "./connections.ts";
export type { AgreedLoss } from "./contract-forms.ts";
export { type ContractLook, lookAtContract, type OpenForm, type OpenMigration } from "./contract-look.ts";
export { listFits, type RenamedControl } from "./control.ts";
export type { FillTask, GivenOutTask, RecordWork, TakeTask } from "./fill.ts";
export { announce, fits, type ProcessAbout, withdraw } from "./fits.ts";
export { changesOfForms, type Form, type FormChange, type FormStep } from "./forms.ts";
export { readAsApp } from "./journal.ts";
export { type LookedAt, lookAtDatabases } from "./look.ts";
export { fitsWhole } from "./missing-parts.ts";
export {
  type MonthsWaiting,
  type NightlyWork,
  type NightProblem,
  nightReasons,
  startNightlyWork,
} from "./nightly.ts";
export { hasNoRights, noRights } from "./no-rights.ts";
export type { KeptDays } from "./old-months.ts";
export { type SignsOfLife, startSigns } from "./signs.ts";
export { type Fill, type Step, type Steps, stepsOf } from "./steps.ts";

export interface RunOptions {
  /** With the account that may change tables. */
  readonly database: Omit<DatabaseOptions, "keyOf" | "max" | "signal">;
  /** The account of the app, when it is another one. It gets the rights that it needs in each table. */
  readonly app?: AppAccount;
  /** The name of the database with the list of companies, for an app with many. It is on the same server. */
  readonly controlName?: string;
  readonly history: History;
  /** For how many days the app keeps its history. Months that are older and empty are taken away. Absent: all stay. */
  readonly historyDays?: number;
  /** Without it, a migration that has a fill value is refused before the first step. */
  readonly work?: RecordWork;
  /** For `contract`: who agreed that a form of our own tables takes something of the app or its people away. */
  readonly agreed?: AgreedLoss;
  /**
   * Aborted: the run stops after the step, or the batch of filling, that is running, gives the lease back and throws the
   * reason (rule 30).
   */
  readonly signal?: AbortSignal;
  /** Called before anything is changed, with what a person has to know. The run goes on. */
  readonly onWarning?: (warning: MigrationProblem) => void;
}
export interface RunResult {
  readonly done: readonly string[]; // the names of the files
  /** The control database has another name than the one to which the list went: it was renamed, or this is a copy. */
  readonly renamed?: { readonly before: string; readonly now: string };
  /** The forms to which the framework's own tables were brought, or that were contracted. */
  readonly framework?: readonly Form[];
  /** Why `contract` left the next form of the framework's own tables as it was. */
  readonly frameworkStopped?: MigrationProblem;
  /** Why `contract` left the next one as it was. */
  readonly stopped?: MigrationProblem;
}

const closeMs = 5000;
const againMs = 200;

/**
 * Brings the database to the last finished migration, so that the release before it goes on. A run that was killed goes
 * on where it stopped (rules 20 and 61). Throws a `DatabaseError` when the server cannot be used, and then it can be started again.
 */
export const expand = (options: RunOptions): Promise<Outcome<RunResult>> => expandWithin(options, usualWaits);

/** For tests: `index.ts` does not offer it, so nobody else can change how long a step waits, or which forms there are. */
export const expandWithin = (options: RunOptions, waits: Waits, known = ourForms): Promise<Outcome<RunResult>> =>
  runWith(options, waits, expandWith, known);

/**
 * Contracts the migrations that were expanded, the oldest first, and each only when no process needs what was there before
 * it, 24 hours after it was expanded, and when its records keep its rules (rules 42 to 46). It fails only when none could
 * be contracted (rule 50). Throws as `expand` does.
 */
export const contract = (options: RunOptions): Promise<Outcome<RunResult>> => contractWithin(options, usualWaits);

/** For tests, as `expandWithin`. */
export const contractWithin = (options: RunOptions, waits: Waits, known = ourForms): Promise<Outcome<RunResult>> =>
  runWith(options, waits, contractWith, known);

/** Code is refused until the run can carry it out, or the new field would stay empty and nobody would hear of it. */
function refusedAtOnce(app: AppAccount | undefined, { finished }: History): MigrationProblem | undefined {
  const withCode = finished.find(({ migration }) => migration.code !== undefined);
  return withCode === undefined
    ? wrongAccount(app)
    : {
        code: "migration.unsupported_change",
        message: "This version of the framework cannot run the code of a migration yet.",
        where: [{ file: `migrations/${withCode.name}.ts` }],
        fix: "Take the code out and plan again, and fill the field with an action of the app.",
      };
}

async function runWith(
  { database, app, controlName, history, historyDays, work, agreed, signal, onWarning }: RunOptions,
  waits: Waits,
  run: (means: Means, finished: Finished) => Promise<Outcome<RunResult>>,
  known: KnownForms,
): Promise<Outcome<RunResult>> {
  const { engine } = database;
  const given = checkGiven(history);
  if (!given.ok) {
    return given;
  }
  const wrong = refusedAtOnce(app, given.history);
  if (wrong !== undefined) {
    return { ok: false, problems: [wrong] };
  }
  const { finished } = given.history;
  if (finished.length === 0) {
    return { ok: true, done: [] };
  }
  signal?.throwIfAborted();
  // A step and the lease try again by rules of their own (rules 16 and 18).
  const pool = await openPool({ ...database, max: 2, triesAgain: false });
  let control: Pool | undefined;
  try {
    if (controlName !== undefined) {
      control = await openPool({ ...database, name: controlName, max: 1, triesAgain: false });
    }
    if (await hasProgramBetween(pool, engine)) {
      onWarning?.(programBetween);
    }
    // Before anything is written: this can be the database of another app.
    await refuseOther(pool, engine, finished, known);
    // Before anything is written, also the table of the lease.
    const first = await listOf(pool, control, engine, known);
    if (run === contractWith) {
      refuseNotMoved(first);
    }
    if (control !== undefined) {
      await onServer(control, engine, (query) => tryTables(query, engine));
    }
    await onServer(pool, engine, async (query) => {
      await tryTables(query, engine);
      await makeJournal(query, engine, undefined, known.own);
    });
    const lease = await takeLease(pool, engine);
    try {
      await untilStill(lease, engine, waits.quietMs, signal);
      // Once more: another run can have ended since the first look, also one of a newer version.
      const newer = await lease.hold((query) => formProblem(query, engine, "change", known));
      if (newer !== undefined) {
        throw stop(newer);
      }
      const list = await listOf(pool, control, engine, known);
      const own = { app, give: rightsFor(engine, app), work, agreed, historyDays, known, ...(control && { control }) };
      const means = { lease, engine, signal, waits, ...own };
      const runIt = (makesKey: boolean) => run({ ...means, makesKey }, finished);
      return await (list === undefined
        ? runIt(true)
        : besideList(means, { records: pool, ...list }, () => runIt(false)));
    } finally {
      await lease.giveBack();
    }
  } catch (error) {
    if (error instanceof RunStopped) {
      return { ok: false, problems: [error.problem] };
    }
    throw error;
  } finally {
    await Promise.all([pool, control].map((one) => one?.close(AbortSignal.timeout(closeMs))));
  }
}

/** Takes the control database first, and moves the list there once the tables beside the records are right. */
async function besideList(
  means: Omit<Means, "makesKey">,
  { records, control, found }: ControlList & { readonly records: Pool },
  work: () => Promise<Outcome<RunResult>>,
): Promise<Outcome<RunResult>> {
  const moves = found.next === "move" || found.next === "new";
  const watched = moves ? await untilGone(means) : new Set<string>();
  await claimControl(means, control, found, means.known.own);
  // Before the records: without the list, no server of the new version can answer anybody.
  await expandControlForms({ ...means, makesKey: false }, control, means.known);
  const outcome = await work();
  if (outcome.ok) {
    await bringControl(means, { records, control }, found, watched, means.known.own);
  }
  const { before, control: now } = found;
  return outcome.ok && before !== undefined ? { ...outcome, renamed: { before, now } } : outcome;
}

/**
 * Rule 19. The run before may be dead, while the server still does what it asked for. Whoever looked at the tables now
 * would do the same step a second time. Nobody waits behind this run meanwhile, so it has the time of rule 25.
 */
async function untilStill(lease: Lease, engine: Engine, atMostMs: number, signal: AbortSignal | undefined) {
  const end = performance.now() + atMostMs;
  while (await lease.hold((query) => isChanging(query, engine))) {
    signal?.throwIfAborted();
    if (performance.now() > end) {
      throw stop({
        code: "migration.blocked",
        message: "The run had to wait too long, because the server still works on another change of a table.",
        where: [{ place: "the database" }],
        fix: "Wait until that change is done, or end it on the server. It can be of a run that was killed. Then start again.",
      });
    }
    await sleep(againMs);
  }
}

const stop = (problem: MigrationProblem) => new RunStopped(problem);

const newName = () => `sys_try_${randomBytes(5).toString("hex")}`;

/** Finds out if the account may change tables (rule 15). A table that is there is never touched. */
export async function tryTables(query: Query, engine: Engine, nameOf: () => string = newName): Promise<void> {
  const names = await namesOnServer(query, engine);
  let name = nameOf();
  while (names.has(name)) {
    name = nameOf();
  }
  const table = quoted(engine, name);
  try {
    await query(`CREATE TABLE ${table} (a int NOT NULL)`, []);
    await query(`CREATE INDEX ${quoted(engine, `${name}_ix`)} ON ${table} (a)`, []);
    await query(`ALTER TABLE ${table} ADD COLUMN b int`, []);
    await query(`DROP TABLE ${table}`, []);
  } catch (error) {
    if (!(error instanceof DatabaseError) || error.code !== "database.failed") {
      throw error;
    }
    throw stop({
      code: "migration.not_allowed",
      message: "This account may not make, change and drop tables in this database.",
      where: [],
      fix: "Use an account that may change tables.",
    });
  }
}

interface Means {
  readonly lease: Lease;
  readonly engine: Engine;
  readonly app: AppAccount | undefined;
  readonly give: Give;
  readonly signal: AbortSignal | undefined;
  readonly waits: Waits;
  readonly work: RecordWork | undefined;
  readonly historyDays: number | undefined;
  readonly makesKey: boolean;
  readonly known: KnownForms;
  readonly agreed: AgreedLoss | undefined;
  readonly control?: Pool;
}

async function expandWith(means: Means, finished: Finished): Promise<Outcome<RunResult>> {
  const { lease, engine } = means;
  const [lines, names] = await lease.hold(async (query) => [
    await readJournal(query),
    await namesOnServer(query, engine),
  ]);
  refuseUnknown(lines, finished);
  await giveOwn(means, finished);
  const expanded = new Set(lines.filter(({ part, step }) => part === "expand" && step === "end").map(hashIn));
  // A first run that stopped goes on with the model that it began with, also when there are more files now (rule 61).
  const begun = lines.find(({ part, step }) => part === "expand" && step === "begin");
  const at = begun === undefined ? -1 : finished.findIndex(({ migration }) => hashOf(migration) === begun.migration);
  const isFirst = expanded.size === 0;
  const past = !isFirst ? [] : begun === undefined ? finished : finished.slice(0, at + 1);
  if (isFirst) {
    await createAll({ ...means, lines, names }, past);
  }
  const framework = await expandForms(means, means.known);
  const later = finished.filter((one) => !past.includes(one) && !expanded.has(hashOf(one.migration)));
  await expandLater(means, finished, later);
  await finish(means, finished);
  await lease.hold((query) => endForm(query, means.known.own));
  return {
    ...{ ok: true, done: [...past, ...later].map(({ name }) => name) },
    ...(framework.length > 0 && { framework }),
  };
}

async function contractWith(means: Means, finished: Finished): Promise<Outcome<RunResult>> {
  const lines = await means.lease.hold(readJournal);
  refuseUnknown(lines, finished);
  if (!lines.some(({ part, step }) => part === "expand" && step === "end")) {
    return { ok: true, done: [] };
  }
  const unready = await means.lease.hold((query) => formProblem(query, means.engine, "serve", means.known));
  if (unready !== undefined) {
    throw stop(unready); // The steps of this version count with its own form.
  }
  await giveOwn(means, finished);
  // Neither waits for the other: what stands in the way of the one says nothing about the other.
  const forms = await contractForms(means, means.known);
  const { done, stopped } = await contractAll(means, finished, lines);
  if (stopped === undefined) {
    await finish(means, finished);
  }
  const problems = [forms.stopped, stopped].filter((problem) => problem !== undefined);
  if (problems.length > 0 && done.length + forms.done.length === 0) {
    return { ok: false, problems };
  }
  return {
    ...{ ok: true, done },
    ...(stopped && { stopped }),
    ...(forms.done.length > 0 && { framework: forms.done }),
    ...(forms.stopped && { frameworkStopped: forms.stopped }),
  };
}

/**
 * Before the first table, so a table without named rights, or an account that is not there, stops a run that has changed
 * nothing.
 */
async function giveOwn({ lease, engine, give }: Means, finished: Finished): Promise<void> {
  const last = finished.at(-1);
  for (const { name } of last === undefined ? [] : tablesFor(engine, last.migration, finished)) {
    rightsIn(name);
  }
  const ofRun = journalTables(engine).map(({ name }) => name);
  await lease.hold((query) => give(query, ofRun));
}

/**
 * What an earlier run could not do: the account of the app can be named later (rule 62), and a database can be older than
 * the table of the key for tokens. And the months of the history, which every run makes anew as far as they are missing, and what
 * PostgreSQL has to know of each table.
 */
async function finish(means: Means, finished: Finished): Promise<void> {
  const { lease, engine, give } = means;
  const last = finished.at(-1);
  if (last !== undefined) {
    const made = tablesFor(engine, last.migration, finished);
    await lease.hold(async (query) => {
      for (const table of made.filter(({ name }) => name === homeTable || name === tokenKeyTable)) {
        await makeTable(query, means, table);
      }
      const elsewhere = means.makesKey ? await elsewhereIn(query, engine) : undefined;
      if (elsewhere !== undefined) {
        throw stop(elsewhere); // This run was frozen, and the list went away meanwhile.
      }
      const names = await namesOnServer(query, engine);
      await give(
        query,
        made.map(({ name }) => name).filter((name) => names.has(name)),
      );
      for (const one of [addingMonth, emptyingMonth]) {
        await makeProcedure(query, engine, one, means.app && nameOf(engine, means.app));
      }
    });
    for (const table of made.filter(({ splitBy }) => splitBy !== undefined)) {
      await takeTurn(means, { name: `make-months ${table.name}` }, (query) => makeMonths(query, engine, table));
    }
    const ours = new Set(made.map(({ name }) => name));
    for (const one of await lease.hold((query) => tablesWithoutHint(query, engine, ours))) {
      const task = { name: `hint-workspaces ${one.name}`, isTriedOnce: true };
      await takeTurn(means, task, (query) => hintWorkspaces(query, one)).catch(leaveForNextRun);
    }
    const { historyDays } = means;
    const old = historyDays === undefined ? [] : await lease.hold((query) => oldMonths(query, engine, historyDays));
    for (const one of old) {
      const name = `remove-month ${one.table} ${one.month}`;
      // An empty month harms nobody.
      await takeTurn(means, { name, isTriedOnce: true }, (query, closeAfter) =>
        removeIfEmpty(query, engine, one, closeAfter),
      ).catch(leaveForNextRun);
    }
  }
}

/** For a table that somebody holds, such as a backup. */
function leaveForNextRun(error: unknown): void {
  if (!(error instanceof RunStopped) || error.problem.code !== "migration.blocked") {
    throw error;
  }
}

const hashIn = ({ migration }: Line) => migration;
