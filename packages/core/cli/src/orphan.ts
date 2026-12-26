// Ends the process of an app whose window or `dev` was killed, if its code hangs: then it hears of no pipe and of no signal.
import { Worker } from "node:worker_threads";

/** What the thread gets. */
export interface Watched {
  /** The process that started this one. */
  readonly parent: number;
  /** Rises as long as the code of the app lets anything else run. */
  readonly beats: Int32Array;
}

const betweenBeats = 500;

export function endAsOrphan(): void {
  const beats = new Int32Array(new SharedArrayBuffer(4));
  setInterval(() => Atomics.add(beats, 0, 1), betweenBeats).unref();
  const workerData: Watched = { parent: process.ppid, beats };
  // Without the options of this process, or it would ask for the port of the debugger too.
  new Worker(new URL("./orphan-in-thread.js", import.meta.url), { workerData, execArgv: [] }).unref();
}
