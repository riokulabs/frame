// What the code of an action gets as `ctx` (RFC 23).
import type { PluginContext } from "./capabilities.ts";
import type { DataAccess } from "./data-access.ts";
import type { Settings } from "./settings.ts";

export interface ActionContext {
  /** When the action began, such as "2026-12-23T09:00:00.000Z". The same in each try. */
  readonly now: string;
  /** Those of the plugin that the action belongs to. */
  readonly settings: Settings;
  readonly data: DataAccess;
  readonly use: PluginContext["use"];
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
