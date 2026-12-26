// A thread beside the code of the app, which goes on also while that hangs.
import { workerData } from "node:worker_threads";
import type { Watched } from "./orphan.ts";

const { parent, beats }: Watched = workerData;
const betweenLooks = 1_000;
/** An app that still hears something stops by itself, and may take its time. */
const mostSilentLooks = 3;

let last = -1;
let silent = 0;
setInterval(() => {
  const now = Atomics.load(beats, 0);
  silent = process.ppid !== parent && now === last ? silent + 1 : 0;
  last = now;
  if (silent >= mostSilentLooks) {
    process.kill(process.pid, "SIGKILL");
  }
}, betweenLooks);
