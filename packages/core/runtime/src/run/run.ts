// Runs an app as the whole program of a process (RFC 11 rules 31 to 38, RFC 20 rule 35).
import { type AppRun, safeText } from "@unpublished/contracts";
import { endedProcess, isLoadingCode, startApp, uncaughtError } from "@unpublished/kernel";
import { prepareApp } from "../prepare/prepare.ts";
import { report, write } from "./report.ts";

/** Prepares and starts an app, and ends the process when the app has stopped. Call it once in a process. */
export async function runApp(appFolder: string): Promise<never> {
  let run: AppRun | undefined;

  function end(code: number): never {
    process.removeAllListeners("exit"); // Those of plugins could change the exit code, and ours tell of an end from outside.
    process.exit(code);
  }

  function onSignal(): void {
    if (run === undefined) {
      end(0); // Nothing was started, so there is nothing to stop.
    }
    run.stop();
  }

  function onError(error: unknown): void {
    if (run !== undefined) {
      run.fail(error);
    } else if (!isLoadingCode()) {
      // Otherwise the loader reports it, with the name of the plugin.
      report([uncaughtError(error)]);
      end(1);
    }
  }

  /** Something else ended the process. While the code of a plugin is loaded, the loader's listener comes first. */
  function onExit(): void {
    report(run === undefined ? [endedProcess()] : run.endedFromOutside());
    process.exit(1); // Now, because a later listener could still change the exit code.
  }

  process.on("exit", onExit).on("SIGTERM", onSignal).on("SIGINT", onSignal);
  process.on("uncaughtException", onError).on("unhandledRejection", onError);
  setInterval(() => {}, 2 ** 30); // Keeps the process alive when the app has nothing open.

  const prepared = await prepareApp(appFolder);
  if (!prepared.ok) {
    report(prepared.problems, prepared.warnings);
    return end(1);
  }
  const { app, resting } = prepared.value;
  for (const { id, on } of resting) {
    const why =
      on === undefined
        ? "rests, because the app does not have the plugin that it is about"
        : `on ${safeText(on)} rests, because the app has no plugin ${safeText(on.split(".", 1).join())}`;
    write(2, `The hook ${id} ${why}.\n`);
  }
  run = startApp(app);
  if (await run.running) {
    write(1, `${safeText(app.config.app)} is running\n`);
  }
  const problems = await run.ended;
  report(problems);
  return end(problems.length === 0 ? 0 : 1);
}
