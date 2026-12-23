// Runs an app as the whole program of a process (RFC 11 rules 31 to 38).
import { writeSync } from "node:fs";
import {
  type AppRun,
  type LoadProblem,
  type LockProblem,
  type ResolveProblem,
  type RunProblem,
  safeText,
} from "@unpublished/contracts";
import { endedProcess, inWords, loadApp, startApp, uncaughtError } from "@unpublished/kernel";

type Output = 1 | 2;
const longestPause = 1_000; // Milliseconds. A reader that takes nothing for so long does not hold up the end.

/** Writes all of it before it returns, because the process may end right after. A pipe takes only a part at a time. */
function write(output: Output, text: string): void {
  const bytes = Buffer.from(text);
  let written = 0;
  let last = performance.now();
  while (written < bytes.length) {
    try {
      written += writeSync(output, bytes, written);
      last = performance.now();
    } catch (error) {
      const isFull = error instanceof Error && "code" in error && error.code === "EAGAIN";
      if (!isFull || performance.now() - last > longestPause) {
        return; // Nobody reads it any more.
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
  }
}

const report = (problems: readonly (LoadProblem | LockProblem | ResolveProblem | RunProblem)[]) =>
  write(2, problems.map(inWords).join(""));

/** Loads and starts an app, and ends the process when the app has stopped. Call it once in a process. */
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
    } else if (process.listenerCount("unhandledRejection") === 1) {
      // While a plugin is being loaded, the loader listens too, and reports the error with the name of the plugin.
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

  const loaded = await loadApp(appFolder);
  if (!loaded.ok) {
    report(loaded.problems);
    return end(1);
  }
  run = startApp(loaded.app);
  if (await run.running) {
    write(1, `${safeText(loaded.app.config.app)} is running\n`);
  }
  const problems = await run.ended;
  report(problems);
  return end(problems.length === 0 ? 0 : 1);
}
