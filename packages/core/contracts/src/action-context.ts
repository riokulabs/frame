// What the code of an action gets as `ctx` (RFC 23).
import type { RoundingCode } from "./amounts/amounts.ts";
import type { Log, Measure } from "./app-log.ts";
import type { Can } from "./can.ts";
import type { PluginContext } from "./capabilities.ts";
import type { Data } from "./data-access.ts";
import type { Returned, Shapes } from "./define-action.ts";
import type { Duration } from "./duration.ts";
import type { JobDefinition } from "./jobs/jobs.ts";
import type { UseService } from "./services/services.ts";
import type { Settings } from "./settings.ts";

/** `Names` are those in `rounds` of the definition. */
export interface ActionContext<Names extends string = never> extends RoundingCode<Names> {
  /** When the action began, such as "2026-12-23T09:00:00.000Z". The same in each try. */
  readonly now: string;
  /** Those of the plugin that the action belongs to. */
  readonly settings: Settings;
  readonly data: Data;
  /** Whether whoever asks has a right: `if (await can("line.read", "price"))`. Not in an action with `runsAs`. */
  readonly can: Can;
  /** Gives a service with the rights and inside the transaction of this action, or by its name what a plugin offers. */
  readonly use: PluginContext["use"] & UseService;
  /** Each entry has the number of the request by itself. It is there also if nothing is saved in the end, and for each try. */
  readonly log: Log;
  /** Runs a function, and the line of a slow request says how long that took: `measure("mail company", () => fetch(url))`. */
  readonly measure: Measure;
  /** A new ID of version 7. Each try gets the same ones in the same order. */
  newId(): string;
  run(action: string, input: unknown): Promise<Readonly<Record<string, unknown>>>;
  /** `record` is the ID of the record that the event is about. */
  emit(event: string, record: string): void;
  /**
   * Enqueues a job, which runs once this action is saved. `after` is a time in words of 366 days at most, such as "2 hours".
   * Without it, the job is due at once. If the action fails, there is no job.
   *
   * A job with a role of its own, and one of a plugin, gets only IDs of records that whoever asks may read. They are looked
   * up at the end of the action, which otherwise fails with `data.not_found`. That holds only for a field with `id()`:
   * nobody looks at a plain text, so with it whoever sends the text could have any record read.
   */
  later<const I extends Shapes>(
    job: JobDefinition<I>,
    input: NoInfer<Returned<I>>,
    options?: { readonly after?: Duration },
  ): void;
}
