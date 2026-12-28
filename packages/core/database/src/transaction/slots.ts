// Where the values of a question stand while its statement is built (RFC 82 rules 5 to 9).
import { type Expression, expressionBuilder } from "kysely";

/** A value as it stands in a statement: as it is, or one of `stored`. */
export type Sent = string | number | boolean | null | Expression<unknown>;
export type InSql<S extends Sent> = Expression<S extends Expression<infer Inner> ? Inner : S>;

/**
 * In the place of a value. Whoever builds a statement does not get the value itself, so a text cannot depend on it without
 * anybody knowing. Both functions depend on nothing but the value.
 */
export interface Slot<T> {
  /** For what the text depends on, such as whether a text is empty, or how long a list is. */
  ask<A extends number | boolean>(question: (value: T) => A): A;
  /** The value stands here, changed by this. */
  send<S extends Sent>(change: (value: T) => S): InSql<S>;
}
/** Each value is read out of the values of the question. */
export type SlotOf<Given> = <T>(read: (given: Given) => T) => Slot<T>;

const build = expressionBuilder<Record<string, Record<string, unknown>>, string>();

/** For a statement that is built once, for this value. */
export function held<T>(value: T): Slot<T> {
  return {
    ask: (question) => question(value),
    send<S extends Sent>(change: (value: T) => S) {
      const sent: Sent = change(value);
      return (typeof sent === "object" && sent !== null ? sent : build.val(sent)) as InSql<S>;
    },
  };
}
/** For `send`: the value goes to the server as it is. */
export const asItIs = <T>(value: T): T => value;
