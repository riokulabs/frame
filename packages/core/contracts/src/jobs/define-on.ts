// How an author says which jobs follow an event. Nothing here checks anything: the start reports every mistake at once.
import type { ActionContext } from "../action-context.ts";
import { noteDefinition } from "../noted.ts";

/** Something that happened to one record. It never has a value: the job reads the record with its own rights. */
export interface RecordEvent {
  /** Such as "invoice.paid" or "invoice.updated". */
  readonly name: string;
  /** The ID of the record. */
  readonly record: string;
  /** The one that the record has after the change. */
  readonly version: number;
  readonly at: string;
  /** The names of the fields that changed, sorted. Empty for an event that code or a transition names. */
  readonly changed: readonly string[];
}
export interface FollowInput {
  readonly event: RecordEvent;
  /** Saves the job with the change, or not at all. Up to 10 for each event, in each `on`. */
  readonly later: ActionContext["later"];
}
export type Follow = (given: FollowInput) => void;
/** A function that is `async` fits `void` too. It would go on after the change was saved, and nobody would hear of its error. */
type NotAsync<F> = F extends (...given: never[]) => PromiseLike<unknown> ? never : unknown;

/** What `on` returns. */
export interface OnDefinition {
  readonly kind: "on";
  /** Only for messages: the events. */
  readonly name: string;
  readonly events: string | readonly string[];
  readonly follow: Follow;
}

/**
 * Says which jobs follow an event: one that an action or a transition names, or `created`, `updated`, `deleted` or `restored`
 * behind the name of a collection.
 *
 *     export const receipt = on("invoice.paid", ({ event, later }) => later(sendReceipt, { invoice: event.record }));
 *
 * `follow` runs while the change is saved. If it throws, nothing is saved.
 */
export function on<F extends Follow>(events: string | readonly string[], follow: F & NotAsync<F>): OnDefinition {
  const own = Array.isArray(events) ? [...events] : events;
  const name = Array.isArray(own) ? own.filter((one) => typeof one === "string").join(", ") : own;
  return noteDefinition("on", name, Object.freeze({ kind: "on", name, events: own, follow } as OnDefinition));
}
