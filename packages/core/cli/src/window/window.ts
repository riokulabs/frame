// The window of an app in development: runs the app in a process of its own, and shows what it says (RFC 54 rules 2 to 8).
import { spawn } from "node:child_process";
import inspector from "node:inspector";
import { fileURLToPath } from "node:url";
import { inWords } from "@unpublished/kernel";
import { sourceMaps } from "../child.ts";
import { Shower, Terminal } from "./shower.ts";
import { inWordsOf } from "./words.ts";

export { Shower, Terminal } from "./shower.ts";
export { inWordsOf, type Said } from "./words.ts";

const module = fileURLToPath(new URL("./app-in-child.js", import.meta.url));

/** Starts the process of an app, which finds a pipe for its events at the number 3. */
export const spawnApp = (path: string, folder: string) =>
  spawn(process.execPath, [...process.execArgv, ...sourceMaps, path, folder], {
    detached: true, // A group of its own: Ctrl+C reaches only this process.
    stdio: ["ignore", "pipe", "pipe", "pipe"],
  });

/** Runs the app until it ends, and then ends this process with its exit code. `app` is its name, and `target` that of its database. */
export async function runInWindow(folder: string, app: string, target?: string): Promise<never> {
  inspector.close(); // Otherwise the app could not listen at the same port, and the debugger would find this process.
  const child = spawnApp(module, folder);
  let isStopping = false;
  const pass = (signal: NodeJS.Signals) => {
    isStopping = true;
    child.kill(signal);
  };
  process.on("SIGINT", pass).on("SIGTERM", pass);
  const terminal = new Terminal();
  const shower = new Shower(child.stdio, (event) => inWordsOf(event, app, target), terminal);
  const { code, signal } = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
    (resolve, reject) => {
      child.on("error", reject).on("exit", (code, signal) => resolve({ code, signal }));
    },
  );
  // What is left may wait for a terminal that takes nothing. A signal ends that now.
  process.off("SIGINT", pass).off("SIGTERM", pass);
  await shower.end();
  if (signal !== null && !isStopping) {
    await terminal.write(2, inWords(endedBy(signal)));
  }
  process.exit(code ?? (isStopping ? 0 : 1));
}

export const endedBy = (signal: NodeJS.Signals) => ({
  code: "app.process_ended",
  message: `The signal ${signal} ended the app.`,
  where: [],
  fix: `look at what the app printed last.${signal === "SIGKILL" ? " This signal often means that memory was missing." : ""}`,
});
