// Starts the plugins of a loaded app in order, and stops them in reverse, each within its time (RFC 11 rules 6 to 25).
import type { AppRun, LoadedApp, RunProblem } from "@unpublished/contracts";
import { refuseCalls } from "../connect.ts";
import { showError } from "../show-error.ts";
import {
  endedProcess,
  notAsked,
  orItsProvider,
  type Plugin,
  type Show,
  type Step,
  startPlugin,
  stopPlugin,
} from "./plugin-steps.ts";
import { showAfterRun } from "./show-after-run.ts";
import { ServerStop, StopClock, type StopServer } from "./stop-clock.ts";
import { UncaughtErrors } from "./uncaught-errors.ts";

export { type FoundPlace, placeFinder } from "./find-place.ts";
export { isOwnCode } from "./own-codes.ts";
export { endedProcess } from "./plugin-steps.ts";
export type { StopServer } from "./stop-clock.ts";
export { uncaughtError } from "./uncaught-errors.ts";

/** In milliseconds. */
export interface RunLimits {
  /** For the start of one plugin. */
  start: number;
  /** For the stop of one plugin. */
  stop: number;
  /** For the stop of all of them, from the moment that it was asked for. */
  wholeStop: number;
  /** The same, after an error that nobody caught. */
  afterError: number;
}
const defaults: RunLimits = { start: 10_000, stop: 5_000, wholeStop: 40_000, afterError: 5_000 };
/**
 * The same for the server alone. At 30 and at 3 seconds, it breaks off what still runs, and has one more to send those
 * answers. What is left of the whole stop is for the plugins (RFC 36 rules 37 to 39).
 */
const serverLimits = { wholeStop: 31_000, afterError: 4_000 };

function serverFailed(reason: string, where: string[] = []): RunProblem {
  const fix = "find out what the server waits for or says.";
  return { code: "server.stop_failed", message: `The server could not stop.\n${reason}`, where, fix };
}

/** What is known of an app while it starts, runs and stops. */
interface Progress {
  app: LoadedApp;
  limits: RunLimits;
  clock: StopClock;
  server: ServerStop;
  problems: RunProblem[];
  /** The plugins that a stop has waited for. */
  slow: string[];
  step?: Step | undefined;
  /** The app was running once (rule 13). */
  hasRun: boolean;
  show: Show;
}

/** Gives those that are ready. */
async function startAll(progress: Progress): Promise<Plugin[]> {
  const { app, limits, clock, problems, slow } = progress;
  const ready: Plugin[] = [];
  for (const plugin of app.plugins) {
    progress.step = { plugin: plugin.name, doing: "start" };
    const { isReady, problem } = await startPlugin(
      plugin,
      app.contextOf(plugin.name),
      limits.start,
      clock,
      progress.show,
    );
    progress.step = undefined;
    if (clock.isAsked) {
      slow.push(plugin.name);
    }
    if (isReady) {
      ready.push(plugin);
    }
    if (problem !== undefined) {
      problems.push(orItsProvider(problem, plugin.name, app.resolution));
      clock.ask(limits.wholeStop);
      progress.server.tell("asked", serverLimits.wholeStop);
    }
    if (clock.isAsked) {
      break;
    }
  }
  return ready;
}

async function stopAll(progress: Progress, ready: readonly Plugin[]): Promise<void> {
  const { app, limits, clock, problems, slow } = progress;
  for (const plugin of ready.toReversed()) {
    const hasStop = plugin.code.stop !== undefined;
    if (clock.isOver) {
      problems.push(...(hasStop ? [notAsked(plugin, slow)] : []));
      continue;
    }
    refuseCalls(app.contextOf, plugin.name);
    if (hasStop) {
      slow.push(plugin.name);
      progress.step = { plugin: plugin.name, doing: "stop" };
      const problem = await stopPlugin(plugin, app.contextOf(plugin.name), limits.stop, clock, progress.show);
      progress.step = undefined;
      problems.push(...(problem === undefined ? [] : [problem]));
    }
  }
}

/** Ends no process. `changes` is there for tests. The plugins are stopped only when `stopServer` has finished. */
export function startApp(app: LoadedApp, changes: Partial<RunLimits> = {}, stopServer?: StopServer): AppRun {
  const limits = { ...defaults, ...changes };
  const running = Promise.withResolvers<boolean>();
  const clock = new StopClock();
  const problems: RunProblem[] = [];
  const show: Show = (plugin, thrown) =>
    progress.hasRun ? showAfterRun(app, thrown) : showError(plugin, thrown, app.holdsSecret);
  const server = new ServerStop(stopServer, (error) => {
    const { text, places } = show(undefined, error);
    problems.push(serverFailed(text, places));
  });
  const progress: Progress = { app, limits, clock, server, problems, slow: [], hasRun: false, show };
  const uncaught = new UncaughtErrors();

  async function runAll(): Promise<RunProblem[]> {
    await undefined; // So `startApp` has returned before code of a plugin runs, which may end the process.
    const ready = await startAll(progress);
    progress.hasRun = !clock.isAsked;
    running.resolve(progress.hasRun);
    await clock.asked;
    await server.over;
    await stopAll(progress, ready);
    problems.push(...(server.isLate ? [serverFailed("It had not finished when the stop ended.")] : []));
    clock.cutOff();
    uncaught.finish();
    return [...problems]; // What comes later is not in it.
  }

  function fail(error: unknown): void {
    problems.push(...uncaught.add(error, show));
    if (!clock.isOver) {
      clock.ask(limits.afterError);
      server.tell("failed", serverLimits.afterError);
    }
  }

  function stop(): void {
    if (!clock.isAsked) {
      clock.ask(limits.wholeStop);
      server.tell("asked", serverLimits.wholeStop);
    } else if (!clock.isOver) {
      server.tell("now", 0);
      clock.cutOff();
    }
  }

  function endedFromOutside(): RunProblem[] {
    uncaught.finish();
    return [...problems, endedProcess(progress.step)];
  }

  return { running: running.promise, stop, fail, ended: runAll(), endedFromOutside };
}
