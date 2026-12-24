// Runs an app as the whole program of a process (RFC 11 rules 31 to 38, RFC 20 rules 35 to 45).
import { type AppRun, safeText } from "@unpublished/contracts";
import { endedProcess, isLoadingCode, startApp, uncaughtError } from "@unpublished/kernel";
import { prepareApp } from "../prepare/prepare.ts";
import { attemptsToOpen, StopTime } from "./open.ts";
import { markKeysOf } from "./page-key.ts";
import { report, sayResting, sayWaiting, write } from "./report.ts";
import { nobody, serve, type WhoAsks } from "./serve.ts";
import { waitUntilOpen } from "./wait.ts";

/** Nothing outside says who asks: no option, no setting and no plugin (RFC 36 rule 22). */
export const runApp = (appFolder: string): Promise<never> => runFor(appFolder, nobody);

/** `whoAsks` is for the tests of this package, which nobody else can reach. Prepares and starts an app, and ends the process when the app has stopped. Call it once in a process. */
export async function runFor(appFolder: string, whoAsks: WhoAsks): Promise<never> {
  let run: AppRun | undefined;
  const stopTime = new StopTime();

  function end(code: number): never {
    process.removeAllListeners("exit"); // Those of plugins could change the exit code, and ours tell of an end from outside.
    process.exit(code);
  }

  function onSignal(): void {
    if (run === undefined) {
      end(0); // Nothing was started, so there is nothing to stop.
    }
    run.stop();
    stopTime.ask();
  }

  function onError(error: unknown): void {
    if (run !== undefined) {
      run.fail(error);
      stopTime.fail();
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
  const { app, database, history, resting } = prepared.value;
  sayResting(resting);
  // Once, before the app waits: a key that cannot be kept would be another one, with another warning, at each attempt.
  const keys = database === undefined ? undefined : await markKeysOf(appFolder, app);
  report([], keys?.warning ? [keys.warning] : []);
  const opened =
    database && keys && (await waitUntilOpen(attemptsToOpen(database, history, keys.markKeys), sayWaiting));
  if (opened?.ok === false) {
    report([opened.problem]);
    return end(1);
  }
  const served = await serve(prepared.value, opened?.open, whoAsks);
  if (!served.ok) {
    stopTime.begin();
    await (opened === undefined ? undefined : stopTime.close(opened.open));
    report([served.problem]);
    return end(1);
  }
  const { server } = served;
  run = startApp(app, {}, server && ((how) => server.stop(how)));
  if (await run.running) {
    server?.running();
    write(1, `${safeText(app.config.app)} is running\n`);
  } else {
    stopTime.begin();
  }
  const problems = await run.ended;
  await (opened === undefined ? undefined : stopTime.close(opened.open));
  report(problems);
  return end(problems.length === 0 ? 0 : 1);
}
