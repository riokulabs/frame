// What the code of an action gets as `ctx` (RFC 23).
import type { RoundingCode } from "./amounts/amounts.ts";
import type { PluginContext } from "./capabilities.ts";
import type { Data } from "./data-access.ts";
import type { UseService } from "./services/services.ts";
import type { Settings } from "./settings.ts";

/** `Names` are those in `rounds` of the definition. */
export interface ActionContext<Names extends string = never> extends RoundingCode<Names> {
  /** When the action began, such as "2026-12-23T09:00:00.000Z". The same in each try. */
  readonly now: string;
  /** Those of the plugin that the action belongs to. */
  readonly settings: Settings;
  readonly data: Data;
  /** Gives a service with the rights and inside the transaction of this action, or by its name what a plugin offers. */
  readonly use: PluginContext["use"] & UseService;
  /** A new ID of version 7. Each try gets the same ones in the same order. */
  newId(): string;
  run(action: string, input: unknown): Promise<Readonly<Record<string, unknown>>>;
  /** `record` is the ID of the record that the event is about. */
  emit(event: string, record: string): void;
  /**
   * Enqueues a job, which runs once this action is saved. Without `after`, a number of seconds, it is due at once. If the
   * action fails, there is no job.
   */
  later(job: string, input: unknown, options?: { readonly after?: number }): void;
}
