// Several processes of one app behind one port. The process that was started runs no code of the app: it starts the others.
import cluster from "node:cluster";
import { join } from "node:path";
import { readApp, readCore } from "@unpublished/kernel";
import type { Log } from "../observe/observe.ts";
import { runOthers } from "./first-process.ts";
import { heapFor, type ProcessesProblem, shareSettings } from "./shares.ts";

export { onlyProcess, otherProcess, type ProcessRole, type ProcessState } from "./other-process.ts";
export type { ProcessesProblem };

/** Gives the exit code, once all of them have ended. */
type RunAll = (log: Log) => Promise<number>;

/**
 * Nothing if the app runs in this process alone, also if its settings cannot be read: whoever starts it then says why.
 * Runs no code of the app and follows no secret.
 */
export async function severalProcesses(
  folder: string,
): Promise<{ readonly run: RunAll } | { readonly problem: ProcessesProblem } | undefined> {
  const read = await readApp(folder);
  if (!cluster.isPrimary || !read.ok) {
    return undefined;
  }
  const { settings = {} } = read.app.config;
  const found = await readCore({ settings, envFile: join(folder, ".env") }, process.env);
  const count = found.ok && found.mode.mode === "production" ? found.core.get<number>("processes") : 1;
  if (!found.ok || count === 1) {
    return undefined;
  }
  const shares = shareSettings(found, count);
  const heap = heapFor(count);
  if (!shares.ok) {
    return shares;
  }
  return heap.ok ? { run: (log) => runOthers({ log, variables: shares.variables, options: heap.options }) } : heap;
}
