// How an author defines a background job: work that a change enqueues, and that runs after the change was committed. Nothing
// here checks anything, so that `makeJobs` can report every mistake of all definitions at once.
import type { NoRounds, RoundingCode, Rounds } from "../amounts/amounts.ts";
import { copyWith, type Shapes, type Values } from "../define-action.ts";
import { noteDefinition } from "../noted.ts";
import type { RouteData } from "../routes/routes.ts";
import type { UseService } from "../services/services.ts";
import type { Settings } from "../settings.ts";
import type { Duration } from "./duration.ts";

/** Which job this is, and how far it is. */
export interface JobTry {
  /** The same in each try. Give it to whoever is asked for something, so that a second try does nothing twice. */
  readonly id: string;
  /** Counts from 1. */
  readonly try: number;
  /** Aborted when nobody waits for this try any more. Hand it to `fetch`. */
  readonly signal: AbortSignal;
  /** Ends the job as failed, and it is not tried again. The message goes to the log. */
  giveUp(message: string): never;
}

/** What the code of a job gets. It reads records and changes none. */
export interface JobInput<I extends Shapes = Shapes, R extends Rounds = NoRounds>
  extends RoundingCode<keyof R & string> {
  readonly input: Values<I>;
  /** What the person may see who caused the job, at this moment. With `runsAs`, and in a plugin: what that role may see. */
  readonly data: RouteData;
  /** Gives a service that has the same `data` as this job. */
  readonly use: UseService;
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

export interface JobCode<I extends Shapes, R extends Rounds = NoRounds> {
  readonly input?: I;
  /** A role of the app. Without it, the job runs for whoever caused it. */
  readonly runsAs?: string;
  /** How often it is tried: 1 to 10, and 10 if nothing is said. */
  readonly tries?: number;
  /** In place of `tries`: for how long, 7 days at most. */
  readonly tryFor?: Duration;
  /** How `round` and `divide` round, by a name for each rule. */
  readonly rounds?: R;
  /** What it returns is not used. */
  run(given: JobInput<I, R>): unknown;
}

/** What `job` returns, and what `later` takes. `never` lets a list hold different jobs. */
export interface JobDefinition<I extends Shapes = Shapes> extends Omit<JobCode<I>, "run"> {
  readonly kind: "job";
  readonly name: string;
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
export function job<const I extends Shapes = Record<never, never>, const R extends Rounds = NoRounds>(
  name: string,
  code: JobCode<I, R>,
): JobDefinition<I> {
  return noteDefinition("job", name, copyWith(code, { kind: "job", name }) as unknown as JobDefinition<I>);
}
