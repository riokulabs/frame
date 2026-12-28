// What `contract` would do and what stands in its way, for somebody who has not said yes. It only reads: it takes no lease, writes
// nothing into the journal and fills no record, and the server refuses every change in its transactions.
import { type Engine, openPool, type Pool } from "../connect/connect.ts";
import { checkGiven, type MigrationProblem, type Outcome } from "../plan/plan.ts";
import { quoted } from "../tables/tables.ts";
import { listOf, refuseNotMoved, refuseOther } from "./before-run.ts";
import { type Finished, hashOf } from "./carry-out.ts";
import { contractingOf, openIn, refuseInUse, refuseTooEarly, unsupportedIn } from "./contract.ts";
import { lossesOf, openForms, refuseForm, stepsOfForm } from "./contract-forms.ts";
import { type Find, findRecords } from "./find-records.ts";
import { formProblem } from "./form.ts";
import { type KnownForms, ourForms } from "./forms.ts";
import { isOnlyChecking, namesOnServer, onServer, type Query, readJournal } from "./journal.ts";
import { isLeased, RunStopped } from "./lease.ts";
import type { RunOptions } from "./run.ts";
import type { Step } from "./steps.ts";

/** One that was expanded and not contracted. Tables and columns by their names, as `ticket.code`. */
export interface OpenMigration {
  readonly name: string;
  /** A run was stopped after the older releases were shut out, and the next one goes on there. */
  readonly isBegun: boolean;
  /** What holds for each record from then on. An entry of `takes` stands there with its ID, as `booking.tak_tent`. */
  readonly binds: readonly { readonly column: string; readonly rule: "required" | "unique" | "linked" | "given-out" }[];
  /** Tables and columns that are gone for good afterwards. */
  readonly removes: readonly string[];
  /** Records that are empty there still get their value. */
  readonly fills: readonly { readonly column: string; readonly records: number }[];
  /** The first reason why it cannot be contracted now. Only a run counts what is given out twice. */
  readonly stopped?: MigrationProblem;
}
/** A form of the framework's own tables that was expanded and not contracted. */
export interface OpenForm {
  readonly form: number;
  readonly version: string;
  readonly isBegun: boolean;
  /** Such as `remove sys_job.reason`. */
  readonly changes: readonly string[];
  /** What of the app or its people goes for good, in words. Somebody has to agree to it. */
  readonly losses: readonly string[];
  /** Why it cannot be contracted now. */
  readonly stopped?: MigrationProblem;
}
export interface ContractLook {
  /** The oldest first. Each has to wait for the one before it. */
  readonly open: readonly OpenMigration[];
  /** The same for the framework's own tables, which come first. Neither waits for the other. */
  readonly framework: readonly OpenForm[];
  /** Another run is changing the database at this moment. */
  readonly isRunning: boolean;
}

const closeMs = 5000;
const begin = { postgres: "BEGIN READ ONLY", mariadb: "START TRANSACTION READ ONLY" };

/**
 * Everything that is asked goes in one transaction in which the server itself refuses to change anything, and it is rolled back. So
 * it also holds behind a program that gives each transaction another connection, and no setting stays behind there for others.
 */
function onlyReading(pool: Pool, engine: Engine): Pool {
  return {
    use: (run, signal) =>
      pool.use(async (connection) => {
        await connection.query(begin[engine], []);
        try {
          return await run(connection);
        } finally {
          if (connection.works()) {
            await connection.query("ROLLBACK", []);
          }
        }
      }, signal),
    close: (signal) => pool.close(signal),
  };
}

type LookOptions = Pick<RunOptions, "database" | "controlName" | "history">;

/** Throws as `contract` does if the server cannot be used. */
export const lookAtContract = (options: LookOptions): Promise<Outcome<ContractLook>> => lookWithin(options, ourForms);

/** For tests: `index.ts` does not offer it. */
export async function lookWithin(
  { database, controlName, history }: LookOptions,
  known: KnownForms,
): Promise<Outcome<ContractLook>> {
  const { engine } = database;
  const given = checkGiven(history);
  if (!given.ok) {
    return given;
  }
  const { finished } = given.history;
  const pools: Pool[] = [];
  const open = async (name = database.name) => {
    const pool = onlyReading(await openPool({ ...database, name, max: 1, triesAgain: false }), engine);
    pools.push(pool);
    return pool;
  };
  try {
    const pool = await open();
    const control = controlName === undefined ? undefined : await open(controlName);
    await refuseOther(pool, engine, finished, known);
    refuseNotMoved(await listOf(pool, control, engine, known));
    return { ok: true, ...(await onServer(pool, engine, (query) => look(query, engine, finished, known))) };
  } catch (error) {
    if (error instanceof RunStopped) {
      return { ok: false, problems: [error.problem] };
    }
    throw error;
  } finally {
    await Promise.all(pools.map((pool) => pool.close(AbortSignal.timeout(closeMs))));
  }
}

async function look(query: Query, engine: Engine, finished: Finished, known: KnownForms): Promise<ContractLook> {
  const names = await namesOnServer(query, engine);
  if (!names.has("sys_migration")) {
    throw new RunStopped({
      code: "migration.not_applied",
      message: "No migration of this app was brought to this database yet.",
      where: [],
      fix: "Expand the database with the files of this release.",
    });
  }
  const lines = await readJournal(query);
  const unready = await formProblem(query, engine, "serve", known);
  if (unready !== undefined) {
    throw new RunStopped(unready);
  }
  const framework: OpenForm[] = [];
  for (const { one, isBegun } of await openForms(query, known)) {
    const stopped = await reasonOf(async () => (isBegun ? undefined : refuseForm(query, engine, one)));
    const { form, version } = one;
    const said = { changes: stepsOfForm(one), losses: lossesOf(one) };
    framework.push({ form, version, isBegun, ...said, ...(stopped && { stopped }) });
  }
  const open: OpenMigration[] = [];
  for (const one of openIn(finished, lines)) {
    const { kept: steps } = contractingOf(engine, finished, lines, one);
    const own = lines.filter(({ part, migration }) => part === "contract" && migration === hashOf(one.migration));
    const isBegun = !own.every(isOnlyChecking);
    const fills = await countToFill(query, engine, steps);
    const stopped = await reasonOf(async () => {
      if (!isBegun) {
        await refuseInUse(query, engine, finished, one);
        await refuseTooEarly(query, engine, one);
      }
      await findRecords(one, notFilled(steps)).walk((work) => work(query), undefined);
      const unsupported = unsupportedIn(one, steps, lines);
      if (unsupported !== undefined) {
        throw new RunStopped(unsupported);
      }
    });
    open.push({ name: one.name, isBegun, ...changesIn(steps), fills, ...(stopped && { stopped }) });
  }
  return { open, framework, isRunning: names.has("sys_migration_lease") && (await isLeased(query, engine)) };
}

async function reasonOf(check: () => Promise<void>): Promise<MigrationProblem | undefined> {
  try {
    await check();
    return undefined;
  } catch (error) {
    if (error instanceof RunStopped) {
      return error.problem;
    }
    throw error;
  }
}

const fillsIn = (steps: readonly Step[]) => steps.filter((step) => step.kind === "fill");

/** An empty record that filling still repairs breaks no rule. */
function notFilled(steps: readonly Step[]): readonly Find[] {
  const filled = new Set(fillsIn(steps).map(({ table, column }) => `find-empty ${table}.${column}`));
  return steps.filter((step) => step.kind === "find").filter(({ name }) => !filled.has(name));
}

async function countToFill(query: Query, engine: Engine, steps: readonly Step[]): Promise<OpenMigration["fills"]> {
  const found: { column: string; records: number }[] = [];
  for (const { table, column } of fillsIn(steps)) {
    const text = `SELECT count(*) AS number FROM ${quoted(engine, table)} WHERE ${quoted(engine, column)} IS NULL`;
    found.push({ column: `${table}.${column}`, records: Number((await query(text, [])).rows[0]?.["number"]) });
  }
  return found.filter(({ records }) => records > 0);
}

/** The tables that the framework keeps beside those of the app follow them, so nobody has to hear of them. */
const isOwn = (name: string) => name.startsWith("sys_");

/** What they do to the tables of the app. The names of the steps never change, because the journal has them. */
function changesIn(steps: readonly Step[]): Pick<OpenMigration, "binds" | "removes"> {
  const binds: OpenMigration["binds"][number][] = [];
  const removes: string[] = [];
  for (const step of steps) {
    const [, place = ""] = step.name.split(" ");
    if (step.kind === "take") {
      binds.push({ column: `${step.table}.${step.task.entry}`, rule: "given-out" });
    } else if (step.kind === "sql" && step.about?.does === "require") {
      binds.push({ column: place, rule: "required" });
    } else if (step.kind === "sql" && step.about?.does === "add-index" && step.about.key.kind === "uq") {
      binds.push({ column: `${step.about.table.name}.${step.about.key.columns[1]}`, rule: "unique" });
    } else if (step.kind === "sql" && step.about?.does === "add-foreign-key") {
      binds.push({ column: `${step.about.table.name}.${step.about.key.columns[1]}`, rule: "linked" });
    } else if (step.kind === "sql" && step.removal !== undefined) {
      removes.push(place);
    }
  }
  return { binds: binds.filter(({ column }) => !isOwn(column)), removes: removes.filter((name) => !isOwn(name)) };
}
