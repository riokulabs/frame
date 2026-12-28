// What counts as an error in the log of a server.

interface LogEntry {
  readonly level?: string;
  readonly event?: string;
  readonly error?: { readonly code?: unknown; readonly at?: unknown } | undefined;
}

/** Each server says at its start which routes of the example everybody can call, or every member. Both are meant so. */
const saidAtStart: ReadonlySet<string> = new Set(["route.open", "route.for_all_members"]);

/** The code of its error, of whatever level, or the name of the event if the code of an app threw an error, which has no code. */
export function errorIn({ level, event = "an entry without a name", error }: LogEntry): string | undefined {
  const code = typeof error?.code === "string" ? error.code : undefined;
  if (code !== undefined && saidAtStart.has(code)) {
    return undefined;
  }
  return code ?? (level === "error" || error !== undefined ? event : undefined);
}
