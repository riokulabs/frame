// Contracts the framework's own tables, form after form, before the migrations of the app: from then on no version that only knows
// an older form can use the database, and what only that one needed is taken away.
import { setTimeout as sleep } from "node:timers/promises";
import type { Engine, Pool } from "../connect/connect.ts";
import type { MigrationProblem } from "../plan/plan.ts";
import { carryOut, hashOf, type LongTask, lineOf, type Run, type Task, takeTurn, writeAs } from "./carry-out.ts";
import { youngUntil } from "./contract.ts";
import { type FoundForm, momentIn, processForms, removeSilent } from "./fits.ts";
import { raiseFilled, raiseOldest, readNumbers } from "./form.ts";
import { type Form, type FormStep, type KnownForms, nameOf } from "./forms.ts";
import { formOf, type Line, namesOnServer, type Query, readFormLines } from "./journal.ts";
import { type Lease, RunStopped } from "./lease.ts";
import { besideRecords, letGoTask, taskOf, withoutJournal } from "./run-forms.ts";

/** Who agreed that something of the app or its people goes, and with which forms. */
export interface AgreedLoss {
  readonly by: "terminal" | "target";
  readonly forms: readonly number[];
}
type Means = Omit<Run, "lines" | "names"> & {
  /** The database with the list of companies, if it is another one. */
  readonly control?: Pool;
  readonly agreed?: AgreedLoss | undefined;
};
export interface ContractedForms {
  readonly done: readonly Form[];
  /** Why the next one has to wait. The migrations of the app do not wait for it. */
  readonly stopped?: MigrationProblem;
}

const stop = (problem: MigrationProblem) => new RunStopped(problem);
const againMs = 500;

/** Expanded and not contracted, the oldest first. `isBegun`: older versions are shut out already, and the rest is still to do. */
export async function openForms(
  query: Query,
  { forms }: KnownForms,
): Promise<readonly { readonly one: Form; readonly isBegun: boolean }[]> {
  const { expanded, oldest } = await readNumbers(query);
  const lines = (await readFormLines(query)).filter(({ part }) => part === "contract");
  const linesOf = ({ form }: Form) => lines.filter(({ migration }) => migration === hashOf(formOf(form).migration));
  return forms
    .filter((one) => one.form <= expanded)
    .filter((one) => {
      const own = linesOf(one);
      // A new database has the tables of today, and never had an older form.
      return one.form > oldest || (own.length > 0 && !own.some(({ step, isFinished }) => step === "end" && isFinished));
    })
    .map((one) => ({ one, isBegun: one.form <= oldest }));
}

export async function contractForms(means: Means, known: KnownForms): Promise<ContractedForms> {
  const done: Form[] = [];
  for (const { one, isBegun } of await means.lease.hold((query) => openForms(query, known))) {
    means.signal?.throwIfAborted();
    try {
      await contractForm(means, known, one, isBegun);
    } catch (error) {
      if (!(error instanceof RunStopped) || endsRun.has(error.problem.code)) {
        throw error;
      }
      return { done, stopped: error.problem };
    }
    done.push(one);
  }
  return { done };
}
/** The run has lost its right to change anything, so it does not go on with the app either. */
const endsRun: ReadonlySet<string> = new Set(["migration.lost_lease", "migration.shared_connection"]);

async function contractForm(means: Means, known: KnownForms, one: Form, isBegun: boolean): Promise<void> {
  const { lease, engine, control } = means;
  const list = control && besideRecords(lease, control, engine);
  if (!isBegun) {
    await lease.hold((query) => refuseForm(query, engine, one));
    refuseLoss(one, means.agreed);
    await untilNobodyHas(means, one);
  }
  const run: Run = {
    ...means,
    ...(await lease.hold(async (query) => ({
      lines: await readFormLines(query),
      names: await namesOnServer(query, engine),
    }))),
  };
  if (!isBegun) {
    await writeAs(run, beginningOf(known, one, means.agreed));
    await shutOut(run, one, list);
  }
  await untilSettled(means, one);
  const { form, contract, expand } = one;
  const ofList = list && { ...run, lease: list };
  /** The same steps in both databases, for the tables that both have. */
  const carry = async (
    steps: readonly FormStep[],
    tasksOf: (there: Run, step: FormStep) => readonly (Task | LongTask)[],
  ) => {
    const inOther = ofList ? steps.filter(({ isOfList }) => isOfList).flatMap((step) => tasksOf(ofList, step)) : [];
    await carryOut(run, formOf(form), "contract", [
      ...steps.flatMap((step) => tasksOf(run, step)),
      ...(ofList ? inOther.map((task) => inList(ofList, task)) : []),
    ]);
  };
  const asIs = (there: Run, step: FormStep) => [taskOf(there, step)];
  const removals = contract.filter(({ kind }) => kind === "remove");
  // What was filled while expanding, once more: an older version has added rows without it since.
  await carry(
    [...expand.filter(({ kind }) => kind === "fill"), ...contract.filter(({ kind }) => kind !== "remove")],
    asIs,
  );
  await carry(removals, letGoTask);
  await lease.hold((query) => raiseFilled(query, form));
  await list?.hold((query) => raiseFilled(query, form));
  if (removals.length > 0) {
    await untilSettled(means, one); // Until now, a server of this version could still write and read the old columns.
  }
  await carry(removals, asIs);
  await writeAs(run, [lineOf(formOf(form), "contract", "end")]);
}

/**
 * Looks for older versions a last time and raises the number in one transaction, in which no process can say that it starts. A process
 * writes its row first and reads the number after that, so one that comes behind this is refused. In between, an older version could
 * begin to write what nobody reads any more.
 */
const shutOut = (run: Run, one: Form, list: Lease | undefined): Promise<void> =>
  takeTurn(run, { name: `shut-out-before ${one.form}` }, async (query, closeAfter) => {
    closeAfter(); // If it fails, the transaction ends with the connection.
    for (const text of closing[run.engine]) {
      await query(text, []);
    }
    const [older] = (await processForms(query, run.engine)).filter((process) => isOlder(process, one));
    if (older !== undefined) {
      throw stillInUse(older, one);
    }
    // The other database first, and it is saved there before a process can start again.
    await list?.hold((there) => raiseOldest(there, one.form));
    await raiseOldest(query, one.form);
    await query("COMMIT", []);
  });
/**
 * MariaDB has no lock of a whole table inside a transaction. At this level, reading all of it by its key also locks each gap, so that
 * nobody adds a row. It is set for the session, which ends with this: for the next transaction alone, it would be used up by the
 * question that the lease asks before each statement.
 */
const closing: Readonly<Record<Engine, readonly string[]>> = {
  postgres: ["BEGIN", "LOCK TABLE sys_process IN EXCLUSIVE MODE"],
  mariadb: [
    "SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ",
    "START TRANSACTION",
    "SELECT count(*) FROM sys_process FORCE INDEX (PRIMARY) FOR UPDATE",
  ],
};

/** A step in the other database. The journal beside the records has it too, because no journal stands there. */
const inList = (there: Run, task: Task | LongTask): LongTask => ({
  name: `${task.name} in the list`,
  walk: () => withoutJournal(there, task),
});

/** What the journal says for good: from which version to which, and who agreed to a loss. */
function beginningOf({ forms, reaches }: KnownForms, one: Form, agreed: AgreedLoss | undefined): readonly Line[] {
  const before = forms.find(({ form }) => form === one.form - 1)?.version ?? reaches.version;
  const steps = ["begin", `version ${before} to ${one.version}`];
  const all = lossesOf(one).length > 0 && agreed ? [...steps, `loss agreed by ${agreed.by}`] : steps;
  return all.map((step) => lineOf(formOf(one.form), "contract", step));
}

/** What of the app or its people goes with this form, in words for a person. */
export const lossesOf = ({ contract }: Form): readonly string[] =>
  contract.flatMap((step) => (step.kind === "remove" && step.loses !== "nothing" ? [step.loses.what] : []));

function refuseLoss(one: Form, agreed: AgreedLoss | undefined): void {
  const losses = lossesOf(one);
  if (losses.length > 0 && !agreed?.forms.includes(one.form)) {
    throw stop({
      code: "migration.confirm_loss",
      message: `Form ${one.form} of the framework removes something for good, and nobody agreed to it: ${losses.join(", ")}.`,
      where: [{ place: `form ${one.form}` }],
      fix: "Run it in a terminal and agree, or name the database with --target.",
    });
  }
}

/** Why a form cannot be contracted yet: somebody still runs an older version, or it was expanded less than a day ago. */
export async function refuseForm(query: Query, engine: Engine, one: Form): Promise<void> {
  refuseOlder(await processForms(query, engine), one);
  const until = await youngUntil(query, engine, formOf(one.form));
  if (until !== undefined) {
    throw stop({
      code: "migration.too_early",
      message: `Form ${one.form} of the framework was expanded less than 24 hours ago.`,
      where: [{ place: `form ${one.form}` }],
      fix: `Wait until ${until}, by the clock of the database.`,
    });
  }
}

/** One that does not say which form it knows counts as an older one. */
const isOlder = ({ form }: FoundForm, one: Form) => form === undefined || form < one.form;

function refuseOlder(processes: readonly FoundForm[], one: Form): void {
  const [older] = processes.filter((process) => !process.isSilent && isOlder(process, one));
  if (older !== undefined) {
    throw stillInUse(older, one);
  }
}
const stillInUse = (older: FoundForm, { form }: Form): RunStopped =>
  stop({
    code: "migration.still_in_use",
    message: `The process ${older.name} still runs a version of the framework that does not know form ${form}.`,
    where: [{ place: `form ${form}` }],
    fix: "Stop the processes of older versions. One that was killed counts for a minute more.",
  });

const untilNobodyHas = (means: Means, one: Form): Promise<void> =>
  untilNone(
    means,
    async (query) => (await processForms(query, means.engine)).filter((process) => isOlder(process, one)),
    (active) => refuseOlder(active, one),
  );

/**
 * Waits until every transaction has ended that may have read the numbers of the form before now. Call it once they are saved, in both
 * databases: a server that asked for the time before that could still have read the old number after it.
 */
async function untilSettled(means: Means, one: Form): Promise<void> {
  const { lease, engine, waits } = means;
  const savedAt = await lease.hold((query) => momentIn(query, engine));
  const end = performance.now() + waits.quietMs;
  await untilNone(
    means,
    async (query) => (await processForms(query, engine, savedAt)).filter(({ isSettled }) => !isSettled),
    ([active]) => {
      if (active !== undefined && performance.now() > end) {
        throw stop({
          code: "migration.blocked",
          message: `The process ${active.name} has a transaction that began before this step.`,
          where: [{ place: `form ${one.form}` }],
          fix: "Wait until it has ended, or stop that process. Then start again: the run goes on where it stopped.",
        });
      }
    },
  );
}

/**
 * Waits until no process is left that `find` names. After an outage of the database every process is silent, and may live all the
 * same, so one counts as gone only when it stayed silent while this run was watching.
 */
async function untilNone(
  { lease, engine, waits, signal }: Means,
  find: (query: Query) => Promise<readonly FoundForm[]>,
  onActive: (active: readonly FoundForm[]) => void,
): Promise<void> {
  const silentSince = new Map<string, number>();
  for (;;) {
    const left = await lease.hold(find);
    if (left.length === 0) {
      return;
    }
    onActive(left.filter(({ isSilent }) => !isSilent));
    for (const { id, isSilent } of left) {
      const since = silentSince.get(id) ?? performance.now();
      if (!isSilent) {
        silentSince.delete(id);
      } else if (silentSince.has(id) && performance.now() - since >= waits.silentMs) {
        await lease.hold((query) => removeSilent(query, engine, id));
      } else {
        silentSince.set(id, since);
      }
    }
    await sleep(againMs, undefined, signal === undefined ? {} : { signal }).catch(() => {});
    signal?.throwIfAborted();
  }
}

/** The names of the steps, for whoever has not said yes. */
export const stepsOfForm = ({ contract }: Form): readonly string[] => contract.map(nameOf);
