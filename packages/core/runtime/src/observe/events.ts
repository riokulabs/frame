// What the framework writes into the log (RFC 30 rules 9, 10, 14, 16 and 21). An event that is not here does not compile.

/** There is none for text, because a text can hold what a customer typed. A list has the words that are allowed. */
export type ValueType = "integer" | "number" | "boolean" | "id" | readonly string[];

export interface LogEvent {
  readonly level: "error" | "warn" | "info";
  readonly values?: Readonly<Record<string, ValueType>>;
}

export const events = {
  /** An optional before hook failed and was passed over. */
  "action.hook_skipped": { level: "warn" },
  /** The output had a field that is not stated. */
  "action.output_cut": { level: "warn" },
  /** Code used its `ctx` after it had ended. */
  "action.context_ended": { level: "warn" },
  /** `seconds` is how long ago the first of them was dropped. */
  "log.missing": { level: "warn", values: { dropped: "integer", seconds: "number" } },
  /** The app listens, in production. An entry holds no text, so it names no host and no address (RFC 47 rule 2). */
  "server.listening": { level: "info", values: { port: "integer" } },
  /** Somebody recorded what nobody had stated. */
  "log.unknown_event": { level: "warn" },
} as const satisfies Readonly<Record<string, LogEvent>>;

export type EventName = keyof typeof events;
