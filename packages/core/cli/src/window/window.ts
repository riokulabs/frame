// The window of an app in development: runs the app in a process of its own, and shows what it says (RFC 54 rules 2 to 8).
import { spawn } from "node:child_process";
import inspector from "node:inspector";
import { fileURLToPath } from "node:url";
import { inWords } from "@unpublished/kernel";
import { sourceMaps } from "../child.ts";
import { Shower } from "./shower.ts";

const module = fileURLToPath(new URL("./app-in-child.js", import.meta.url));

/** Runs the app until it ends, and then ends this process with its exit code. `app` is its name. */
export async function runInWindow(folder: string, app: string): Promise<never> {
  inspector.close(); // Otherwise the app could not listen at the same port, and the debugger would find this process.
  const child = spawn(process.execPath, [...process.execArgv, ...sourceMaps, module, folder], {
    detached: true, // A group of its own: Ctrl+C reaches only this process.
    stdio: ["ignore", "pipe", "pipe", "pipe"],
  });
  let isStopping = false;
  const pass = (signal: NodeJS.Signals) => {
    isStopping = true;
    child.kill(signal);
  };
  process.on("SIGINT", pass).on("SIGTERM", pass);
  const shower = new Shower(child.stdio, app);
  const { code, signal } = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
    (resolve, reject) => {
      child.on("error", reject).on("exit", (code, signal) => resolve({ code, signal }));
    },
  );
  // What is left may wait for a terminal that takes nothing. A signal ends that now.
  process.off("SIGINT", pass).off("SIGTERM", pass);
  await shower.end();
  if (signal !== null && !isStopping) {
    await shower.write(2, inWords(endedBy(signal)));
  }
  process.exit(code ?? (isStopping ? 0 : 1));
}

const endedBy = (signal: NodeJS.Signals) => ({
  code: "app.process_ended",
  message: `The signal ${signal} ended the app.`,
  where: [],
  fix: `look at what the app printed last.${signal === "SIGKILL" ? " This signal often means that memory was missing." : ""}`,
});
