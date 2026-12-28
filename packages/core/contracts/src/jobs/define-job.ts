// How an author defines a background job: work that a change enqueues, and that runs after the change was committed. Nothing
// here checks anything, so that `makeJobs` can report every mistake of all definitions at once.
import type { ActionContext } from "../action-context.ts";
import type { NoRounds, RoundingCode, Rounds } from "../amounts/amounts.ts";
import type { Checked, Fixed, Log, Measure } from "../app-log.ts";
import type { Can } from "../can.ts";
import type { Data } from "../data-access.ts";
import { copyWith, type Shapes, type Values, type WithoutCanFor } from "../define-action.ts";
import type { Duration } from "../duration.ts";
import { noteDefinition } from "../noted.ts";
import type { RouteData } from "../routes/routes.ts";
import type { UseService } from "../services/services.ts";
import type { Settings } from "../settings.ts";

/** Which job this is, and how far it is. */
export interface JobTry {
  /** The same in each try. Give it to whoever is asked for something, so that a second try does nothing twice. */
  readonly id: string;
  /** Counts from 1. */
  readonly try: number;
  /** Aborted when nobody waits for this try any more. Hand it to `fetch`. */
  readonly signal: AbortSignal;
  /**
   * Ends the job as failed, and it is not tried again. The text has to be written out in the code: it goes to the log, and stands
   * in the list of failed jobs. The values are those of `log`, and go to the log alone.
   */
  giveUp<const T extends string, const V extends object>(text: T & Fixed<T>, values?: V & Checked<V>): never;
}

/** What `writes` of a job is. `undefined`: it only reads. */
export type JobWrites = readonly string[] | undefined;
type IfWrites<W extends JobWrites, Then, Otherwise = undefined> = W extends readonly string[] ? Then : Otherwise;

/** What the code of a job gets. It changes records only with `writes`. */
export interface JobInput<I extends Shapes = Shapes, R extends Rounds = NoRounds, W extends JobWrites = undefined>
  extends RoundingCode<keyof R & string> {
  readonly input: Values<I>;
  /** What the person may see who caused the job, at this moment. With `runsAs`, and in a plugin: what that role may see. */
  readonly data: IfWrites<W, Data, RouteData>;
  /** Whether that person has a right: `if (await can("line.read", "price"))`. Not with `runsAs`, and it throws in a plugin. */
  readonly can: Can;
  /** With `writes`, as in the `ctx` of an action. */
  readonly run: IfWrites<W, ActionContext["run"]>;
  readonly emit: IfWrites<W, ActionContext["emit"]>;
  readonly newId: IfWrites<W, ActionContext["newId"]>;
  /**
   * Starts another job of this app, or this one again. All of them are saved together with the end of this job, or none is: up to
   * 10,000, and with `writes` up to 100. They run for whoever caused this one, or with a role of their own.
   */
  readonly later: ActionContext["later"];
  /** Gives a service that has the same `data` as this job. */
  readonly use: UseService;
  /** Each entry has the number of the request that caused this job. */
  readonly log: Log;
  /** Runs a function and gives what it gives. A job has no line for a slow request, so its time stands nowhere yet. */
  readonly measure: Measure;
  /** When this try began, such as "2026-12-25T09:00:00.000Z". */
  readonly now: string;
  /** In the job of a plugin: the settings of this plugin. The app has none of its own. */
  readonly settings: Settings;
  /** The ID of the company. */
  readonly workspace: string;
  /** The whole address of a path of the app in this company, for a mail. */
  linkTo(path: `/${string}`): string;
  readonly job: JobTry;
}

export interface JobCode<
  I extends Shapes,
  R extends Rounds = NoRounds,
  W extends JobWrites = undefined,
  As extends string | undefined = string | undefined,
> {
  readonly input?: I;
  /**
   * The collections or fields that it changes. Then its changes and its own end are saved together or not at all, so they
   * happen once. It needs a right with the name of the job, as in `allow("invoice.remind")`. It has 5 seconds and can run
   * several times before it is saved, so it calls no other server.
   */
  readonly writes?: W;
  /** The actions that it runs with `run`. */
  readonly calls?: IfWrites<W, readonly string[], never>;
  /** The events that it emits with `emit`, such as "invoice.sent". */
  readonly emits?: IfWrites<W, readonly string[], never>;
  /** A role of the app. Without it, the job runs for whoever caused it. */
  readonly runsAs?: As;
  /** How often it is tried: 1 to 10, and 10 if nothing is said. */
  readonly tries?: number;
  /** In place of `tries`: for how long, 7 days at most. */
  readonly tryFor?: Duration;
  /**
   * How many jobs may follow from one request, if this job is the first in its chain that says so: up to 10,000,000. Without it,
   * all work that started from one request ends at 100,000 jobs.
   */
  readonly upTo?: number;
  /** How `round` and `divide` round, by a name for each rule. */
  readonly rounds?: R;
  /** What it returns is not used. */
  run(given: WithoutCanFor<As, JobInput<I, R, W>>): unknown;
}

/** What `job` returns, and what `later` takes. `never` lets a list hold different jobs. */
export interface JobDefinition<I extends Shapes = Shapes> extends Omit<JobCode<I, Rounds, readonly string[]>, "run"> {
  readonly kind: "job";
  readonly name: string;
  /** Only work at fixed times has some, and that starts by itself. So `later` does not take it. */
  readonly times?: never;
  run(given: never): unknown;
}

/**
 * Work that runs later, and again after an error, up to 10 times. So everything in it has to bear a second try.
 *
 *     export const sendReceipt = job("invoice.sendReceipt", {
 *       input: { invoice: id("invoice", { required: true }) },
 *       async run({ input, data, use, job }) {
 *         const { number } = await data.invoice.get(input.invoice);
 *         await use(post).send({ key: job.id, text: `Invoice ${number} is paid` });
 *       },
 *     });
 */
export function job<
  const I extends Shapes = Record<never, never>,
  const R extends Rounds = NoRounds,
  const W extends JobWrites = undefined,
  const As extends string | undefined = undefined,
>(name: string, code: JobCode<I, R, W, As>): JobDefinition<I> {
  return noteDefinition("job", name, copyWith(code, { kind: "job", name }) as unknown as JobDefinition<I>);
}
