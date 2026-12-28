// Runs an app as the whole program of a process (RFC 11 rules 31 to 38, RFC 20 rules 35 to 45, RFC 46 rule 14, RFC 54).
import { resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { isLoadingCode, uncaughtError } from "@unpublished/kernel";
import { type Log, makeLog, makeWindowLog, type Output, writeLast, writeNow } from "../observe/observe.ts";
import { onlyProcess, otherProcess, type ProcessRole, severalProcesses } from "../processes/processes.ts";
import { AppLife, type Follows } from "./app-life.ts";
import { releaseOf } from "./release.ts";
import { type FixOf, type LifeProblem, problemEntry, reportInWords, type Warning } from "./report.ts";
import { addCodes, TerminalReporter } from "./reporter.ts";
import { takeHandled, takeRejected } from "./request-context.ts";
import type { WhoAsks } from "./serve.ts";
import { codesIn } from "./system-codes.ts";

export type { AppListener, RequestFrom } from "@unpublished/http";
export type { UnfinishedJob } from "@unpublished/jobs";
export { runTraced } from "./command-trace.ts";
export {
  type App,
  AppError,
  type AppErrorCode,
  type AppErrorDetail,
  type CreateAppOptions,
  createApp,
} from "./create-app.ts";
export { type OpenApp, openApp } from "./opened-app.ts";
export { mailInWords, restingInWords, runningInWords } from "./report.ts";
export type { LogTarget } from "./reporter.ts";
export { nextRuns } from "./schedules.ts";

export interface RunOptions {
  /** For whoever knows more about the way out of a problem before the start, such as the command that comes next. */
  readonly fixOf?: FixOf;
  /** The pipe of the window that reads the events (RFC 54 rule 2). In production nothing goes there. */
  readonly events?: Output;
  /** For whoever runs the app again after each change. */
  readonly follows?: Follows | undefined;
}
export type { Follows };

/** In milliseconds. A plugin can begin something without waiting for it, such as a port that is taken. */
const untilItShows = 50;

/** Listens when it may, unless a stop or an error comes first. Gives the problem if it cannot. */
async function listenInTurn(life: AppLife, { mayListen, mayWork }: Follows, hasFailed: () => boolean) {
  await pause(untilItShows);
  if (hasFailed()) {
    return { listens: false };
  }
  const may = await Promise.race([mayListen().then(() => true), life.finish().then(() => false)]);
  const problem = may ? await life.listen() : undefined;
  if (may && problem === undefined) {
    mayWork().then(() => life.startJobs());
  }
  return { listens: may && problem === undefined, problem };
}

/** Nothing outside says who asks: no option, no setting and no plugin (RFC 36 rule 22). */
export async function runApp(appFolder: string, options: RunOptions = {}): Promise<never> {
  const folder = resolve(appFolder);
  const other = otherProcess();
  const several = other === undefined ? await severalProcesses(folder) : undefined;
  if (several === undefined) {
    return runFor(folder, undefined, options, other);
  }
  if ("run" in several) {
    const { release } = await releaseOf(folder, "production");
    return process.exit(await several.run(makeLog({ release, names: noNames })));
  }
  const none = { mode: "production", wasSeen: false } as const;
  await sayLast(none, { appFolder: folder, fixOf: options.fixOf, events: undefined, problems: [several.problem] });
  return process.exit(1);
}

/** The last words name nothing that has to be compared with a list. */
const noNames = { action: new Set<string>(), job: new Set<string>(), plugin: new Set<string>() };

interface LastWords {
  readonly process?: number | undefined;
  readonly fixOf: RunOptions["fixOf"] | undefined;
  readonly events: RunOptions["events"] | undefined;
  readonly appFolder: string;
  readonly problems: readonly LifeProblem[];
  readonly warnings?: readonly Warning[];
}

/** When nothing of the app is left. After this, it says nothing more. */
async function sayLast(
  life: Pick<AppLife, "mode" | "wasSeen">,
  { appFolder, fixOf, events, problems, warnings = [], process: number }: LastWords,
): Promise<void> {
  const { release } = await releaseOf(appFolder, "development"); // Without one, it is "unknown".
  if (events !== undefined) {
    const window = makeWindowLog({ release, names: noNames, output: events });
    const all = [
      ...problems.map((one) => ["run.problem", one] as const),
      ...warnings.map((one) => ["run.warning", one] as const),
    ];
    for (const [event, one] of all) {
      const { values, about } = problemEntry(one, fixOf);
      window.tell(event, values, about);
    }
    await endLog(window, life);
    return;
  }
  await writeLast(reportInWords(problems, warnings, fixOf));
  // Without its settings, the app does not know where it runs. Then it is production, unless the word says otherwise.
  if ((life.mode ?? process.env["APP__CORE__ENVIRONMENT"]) !== "development") {
    const log = makeLog({ release, names: noNames, process: number });
    addCodes(log, "run.problem", problems);
    addCodes(log, "run.warning", warnings);
    await endLog(log, life);
  }
}

async function endLog(log: Log, { wasSeen }: Pick<AppLife, "wasSeen">): Promise<void> {
  if (wasSeen) {
    log.add("stop.done");
  }
  await log.end();
}

const codesOf = (problems: readonly { readonly code: string }[]) => problems.map(({ code }) => code);

/** `whoAsks` is for the tests of this package, which nobody else can reach. Prepares and starts an app, and ends the process when the app has stopped. Call it once in a process. */
export async function runFor(
  appFolder: string,
  whoAsks: WhoAsks | undefined,
  { fixOf, events, follows }: RunOptions = {},
  role: ProcessRole = onlyProcess,
): Promise<never> {
  const life = new AppLife(appFolder, {
    reporterFor: (prepared) => new TerminalReporter(prepared, { fixOf, events, process: role.number }).open(),
    listensFirst: follows === undefined,
    tellsState: true,
    ...{ whoAsks, follows, process: role.number, onState: role.tell },
  });

  const said = { appFolder, fixOf, events, process: role.number };

  function end(code: number): never {
    process.removeAllListeners("exit"); // Those of plugins could change the exit code, and ours tell of an end from outside.
    process.exit(code);
  }

  function onSignal(): void {
    if (!life.stop()) {
      end(0); // Nothing was started, so there is nothing to stop. A second stop does not wait for the first.
    }
  }

  let uncaught: readonly string[] | undefined;
  function onError(error: unknown): void {
    uncaught ??= codesIn(error);
    // While code is loaded, the loader reports it, with the name of the plugin.
    if (!life.fail(error) && !isLoadingCode()) {
      writeNow(reportInWords([uncaughtError(error)]));
      end(1);
    }
  }

  /** Something else ended the process. While the code of a plugin is loaded, the loader's listener comes first. */
  function onExit(): void {
    writeNow(reportInWords(life.endedFromOutside()));
    process.exit(1); // Now, because a later listener could still change the exit code.
  }

  process.on("exit", onExit);
  role.onStop(onSignal);
  process.on("uncaughtException", onError).on("rejectionHandled", takeHandled);
  process.on("unhandledRejection", (error, promise) => {
    if (!takeRejected(error, promise)) {
      onError(error);
    }
  });
  setInterval(() => {}, 2 ** 30); // Keeps the process alive when the app has nothing open.

  const started = await life.start();
  if (started.state === "failed") {
    if (follows?.failed(codesOf(started.problems), uncaught ?? []) !== true) {
      await sayLast(life, { ...said, problems: started.problems, warnings: started.warnings });
    }
    return end(1);
  }
  if (started.state === "running") {
    role.tell("running");
  }
  const turn =
    started.state === "running" && follows
      ? await listenInTurn(life, follows, () => uncaught !== undefined)
      : undefined;
  const cannotListen = turn?.problem;
  if (cannotListen !== undefined) {
    life.stop();
  }
  const problems = [
    ...(cannotListen === undefined ? [] : [cannotListen]),
    ...(started.state === "running" ? await life.finish() : []),
  ];
  if (turn?.listens !== false || follows?.failed(codesOf(problems), uncaught ?? []) !== true) {
    await sayLast(life, { ...said, problems });
  }
  return end(problems.length === 0 ? 0 : 1);
}
