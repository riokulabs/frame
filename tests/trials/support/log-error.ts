// What counts as an error in the log of a server.

interface LogEntry {
  readonly level?: string;
  readonly event?: string;
  readonly error?: { readonly code?: unknown; readonly at?: unknown } | undefined;
}

/** Each server says at its start that every member can call two routes of the example, which is meant so. */
const saidAtStart = "route.for_all_members";

/** The code of its error, of whatever level, or the name of the event if the code of an app threw an error, which has no code. */
export function errorIn({ level, event = "an entry without a name", error }: LogEntry): string | undefined {
  const code = typeof error?.code === "string" ? error.code : undefined;
  if (code === saidAtStart) {
    return undefined;
  }
  return code ?? (level === "error" || error !== undefined ? event : undefined);
}
