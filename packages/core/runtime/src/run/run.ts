// Runs an app as the whole program of a process (RFC 11 rules 31 to 38, RFC 20 rules 35 to 45, RFC 46 rule 14, RFC 54).
import { resolve } from "node:path";
import type { AppRun } from "@unpublished/contracts";
import type { HttpServer } from "@unpublished/http";
import { endedProcess, isLoadingCode, startApp, uncaughtError } from "@unpublished/kernel";
import type { Log, Output } from "../observe/observe.ts";
import { type PreparedApp, prepareApp } from "../prepare/prepare.ts";
import { attemptsToOpen, leaveSoon, type OpenApp, type Opened, StopTime } from "./open.ts";
import { appKeysOf } from "./page-key.ts";
import { type FixOf, report, sayResting, sayWaiting } from "./report.ts";
import { serve, type WhoAsks } from "./serve.ts";
import { writeTypesAtStart } from "./types-at-start.ts";
import { waitUntilOpen } from "./wait.ts";

export { runningInWords } from "./report.ts";

export interface RunOptions {
  /** For whoever knows more about the way out of a problem before the start, such as the command that comes next. */
  readonly fixOf?: FixOf;
  /** The pipe of the window that reads the events (RFC 54 rule 2). In production nothing goes there. */
  readonly events?: Output;
}

/** Nothing outside says who asks: no option, no setting and no plugin (RFC 36 rule 22). */
export const runApp = (appFolder: string, options: RunOptions = {}): Promise<never> =>
  runFor(resolve(appFolder), undefined, options);

/** `whoAsks` is for the tests of this package, which nobody else can reach. Prepares and starts an app, and ends the process when the app has stopped. Call it once in a process. */
export async function runFor(
  appFolder: string,
  whoAsks: WhoAsks | undefined,
  options: RunOptions = {},
): Promise<never> {
  const { fixOf } = options;
  let run: AppRun | undefined;
  const stopTime = new StopTime();
  const noStart = new AbortController(); // Aborted by a stop that comes before the first plugin starts.
  let usesDatabase = false;

  function end(code: number): never {
    process.removeAllListeners("exit"); // Those of plugins could change the exit code, and ours tell of an end from outside.
    process.exit(code);
  }

  function onSignal(): void {
    if (run === undefined) {
      if (!usesDatabase || noStart.signal.aborted) {
        end(0); // Nothing was started, so there is nothing to stop. A second stop does not wait for the first.
      }
      noStart.abort();
      return;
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
  usesDatabase = prepared.value.database !== undefined;
  const ready = await makeReady(appFolder, prepared.value, whoAsks, { ...options, stop: noStart.signal, stopTime });
  if ("code" in ready) {
    return end(ready.code);
  }
  const { open, server, log, sayRunning } = ready;
  run = startApp(app, {}, (how) => server.stop(how));
  if (await run.running) {
    server.running();
    sayRunning();
  } else {
    stopTime.begin();
  }
  const problems = await run.ended;
  await (open === undefined ? undefined : stopTime.close(open));
  report(problems);
  await log?.end();
  return end(problems.length === 0 ? 0 : 1);
}

interface Before extends RunOptions {
  /** Aborted when the app is asked to stop. */
  readonly stop: AbortSignal;
  readonly stopTime: StopTime;
}
interface Ready {
  readonly open: OpenApp | undefined;
  readonly server: HttpServer;
  readonly log: Log | undefined;
  readonly sayRunning: () => void;
}
/** Opens what has to be there before the first plugin starts. Or gives the exit code, if none may start. */
async function makeReady(
  appFolder: string,
  prepared: PreparedApp,
  whoAsks: WhoAsks | undefined,
  { stop, stopTime, fixOf, events }: Before,
): Promise<Ready | { readonly code: 0 | 1 }> {
  const opened = await openedFor(appFolder, prepared, stop, fixOf);
  if (opened?.ok === false) {
    report([opened.problem], [], fixOf);
    return { code: 1 };
  }
  if (stop.aborted && opened === undefined) {
    return { code: 0 };
  }
  const served = await serve(prepared, opened?.open, whoAsks, events);
  if (!served.ok) {
    stopTime.begin();
    await (opened === undefined ? undefined : stopTime.close(opened.open));
    report([served.problem]);
    return { code: 1 };
  }
  if (stop.aborted && opened !== undefined) {
    await Promise.all([leaveSoon(opened.open), served.log?.end()]);
    return { code: 0 };
  }
  return { open: opened?.open, server: served.server, log: served.log, sayRunning: served.sayRunning };
}

/** Waits until the database is ready. Gives nothing for an app that has none, and after a stop. */
async function openedFor(
  appFolder: string,
  { app, database, history }: PreparedApp,
  stop: AbortSignal,
  fixOf: FixOf | undefined,
): Promise<Opened | undefined> {
  if (database === undefined) {
    return undefined;
  }
  // Once, before the app waits: a key that cannot be kept would be another one, with another warning, at each attempt.
  const { keys, warning } = await appKeysOf(appFolder, app);
  report([], warning === undefined ? [] : [warning]);
  return waitUntilOpen(attemptsToOpen(database, history, keys), (problem) => sayWaiting(problem, fixOf), stop);
}
