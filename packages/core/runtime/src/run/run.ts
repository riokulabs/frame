// Runs an app as the whole program of a process (RFC 11 rules 31 to 38, RFC 20 rules 35 to 45, RFC 46 rule 14).
import { resolve } from "node:path";
import { type AppRun, safeText } from "@unpublished/contracts";
import { endedProcess, isLoadingCode, startApp, uncaughtError } from "@unpublished/kernel";
import { type PreparedApp, prepareApp } from "../prepare/prepare.ts";
import { attemptsToOpen, type Opened, StopTime } from "./open.ts";
import { markKeysOf } from "./page-key.ts";
import { type FixOf, report, sayResting, sayWaiting, write } from "./report.ts";
import { nobody, serve, type WhoAsks } from "./serve.ts";
import { writeTypesAtStart } from "./types-at-start.ts";
import { waitUntilOpen } from "./wait.ts";

export interface RunOptions {
  /** For whoever knows more about the way out of a problem before the start, such as the command that comes next. */
  readonly fixOf?: FixOf;
}

/** Nothing outside says who asks: no option, no setting and no plugin (RFC 36 rule 22). */
export const runApp = (appFolder: string, { fixOf }: RunOptions = {}): Promise<never> =>
  runFor(resolve(appFolder), nobody, fixOf);

/** `whoAsks` is for the tests of this package, which nobody else can reach. Prepares and starts an app, and ends the process when the app has stopped. Call it once in a process. */
export async function runFor(appFolder: string, whoAsks: WhoAsks, fixOf?: FixOf): Promise<never> {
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
  const warnings = await writeTypesAtStart(appFolder, prepared.ok ? prepared.value.app.mode : prepared.mode);
  if (!prepared.ok) {
    report(prepared.problems, [...(prepared.warnings ?? []), ...warnings], fixOf);
    return end(1);
  }
  report([], warnings);
  const { app, resting } = prepared.value;
  sayResting(resting);
  const opened = await openedFor(appFolder, prepared.value, fixOf);
  if (opened?.ok === false) {
    report([opened.problem], [], fixOf);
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

/** Waits until the database is ready. Gives nothing for an app that has none. */
async function openedFor(
  appFolder: string,
  { app, database, history }: PreparedApp,
  fixOf: FixOf | undefined,
): Promise<Opened | undefined> {
  if (database === undefined) {
    return undefined;
  }
  // Once, before the app waits: a key that cannot be kept would be another one, with another warning, at each attempt.
  const { markKeys, warning } = await markKeysOf(appFolder, app);
  report([], warning === undefined ? [] : [warning]);
  return waitUntilOpen(attemptsToOpen(database, history, markKeys), (problem) => sayWaiting(problem, fixOf));
}
