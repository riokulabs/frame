// How an author defines a background job: work that an action enqueues, and that runs after the transaction of the action
// was committed. Nothing here checks anything, so that `makeJobs` can report every mistake of all definitions at once.
import type { ActionContext } from "../action-context.ts";
import type { ReadData } from "../data-access.ts";
import { copyWith, type Shapes, type Values } from "../define-action.ts";
import { noteDefinition } from "../noted.ts";

export interface Job<Input = Readonly<Record<string, unknown>>> {
  /** The same in each try. Give it to whoever is asked for something, so that a second try does nothing twice. */
  readonly id: string;
  readonly input: Input;
  /** Counts from 1. */
  readonly try: number;
  readonly signal: AbortSignal;
  /** Ends the job as failed, and it is not tried again. The message goes to the log. */
  giveUp(message: string): never;
}

export type JobContext = Pick<ActionContext, "now" | "settings" | "use"> & { readonly data: ReadData };

export interface JobCode<I extends Shapes> {
  readonly summary: string;
  readonly input: I;
  /** A role of the app. Without it, the job runs for whoever asked for the action that enqueued it. */
  readonly runsAs?: string;
  /** How often it is tried: 1 to 10, and 10 if nothing is said. */
  readonly tries?: number;
  /** In place of `tries`: for how many seconds, 604800 at most. */
  readonly tryFor?: number;
  run(ctx: JobContext, job: Job<Values<I>>): Promise<void>;
}

/** What `defineJob` returns. `never` lets a list hold different jobs. */
export interface JobDefinition extends Omit<JobCode<Shapes>, "run"> {
  readonly kind: "job";
  readonly name: string;
  run(ctx: JobContext, job: never): Promise<void>;
}

export function defineJob<const I extends Shapes>(name: string, code: JobCode<I>): JobDefinition {
  return noteDefinition("job", name, copyWith(code, { kind: "job", name }) as unknown as JobDefinition);
}
