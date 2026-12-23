// Starts the plugins of a loaded app in order, and stops them in reverse, each within its time (RFC 11 rules 6 to 25).
import type { AppRun, LoadedApp, RunProblem } from "@unpublished/contracts";
import { refuseCalls } from "../connect.ts";
import { endedProcess, notAsked, type Plugin, type Step, startPlugin, stopPlugin } from "./plugin-steps.ts";
import { StopClock } from "./stop-clock.ts";
import { UncaughtErrors } from "./uncaught-errors.ts";

export { endedProcess } from "./plugin-steps.ts";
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

/** What is known of an app while it starts, runs and stops. */
interface Progress {
  app: LoadedApp;
  limits: RunLimits;
  clock: StopClock;
  problems: RunProblem[];
  /** The plugins that a stop has waited for. */
  slow: string[];
  step?: Step | undefined;
}

/** Gives those that are ready. */
async function startAll(progress: Progress): Promise<Plugin[]> {
  const { app, limits, clock, problems, slow } = progress;
  const ready: Plugin[] = [];
  for (const plugin of app.plugins) {
    progress.step = { plugin: plugin.name, doing: "start" };
    const { isReady, problem } = await startPlugin(plugin, app.contextOf(plugin.name), limits.start, clock);
    progress.step = undefined;
    if (clock.isAsked) {
      slow.push(plugin.name);
    }
    if (isReady) {
      ready.push(plugin);
    }
    if (problem !== undefined) {
      problems.push(problem);
      clock.ask(limits.wholeStop);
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
      const problem = await stopPlugin(plugin, app.contextOf(plugin.name), limits.stop, clock);
      progress.step = undefined;
      problems.push(...(problem === undefined ? [] : [problem]));
    }
  }
}

/** Ends no process. `changes` is there for tests. */
export function startApp(app: LoadedApp, changes: Partial<RunLimits> = {}): AppRun {
  const limits = { ...defaults, ...changes };
  const running = Promise.withResolvers<boolean>();
  const clock = new StopClock();
  const problems: RunProblem[] = [];
  const progress: Progress = { app, limits, clock, problems, slow: [] };
  const uncaught = new UncaughtErrors();

  async function runAll(): Promise<RunProblem[]> {
    await undefined; // So `startApp` has returned before code of a plugin runs, which may end the process.
    const ready = await startAll(progress);
    running.resolve(!clock.isAsked);
    await clock.asked;
    await stopAll(progress, ready);
    clock.cutOff();
    uncaught.finish();
    return [...problems]; // What comes later is not in it.
  }

  function fail(error: unknown): void {
    problems.push(...uncaught.add(error));
    clock.ask(limits.afterError);
  }

  function stop(): void {
    if (clock.isAsked) {
      clock.cutOff();
    } else {
      clock.ask(limits.wholeStop);
    }
  }

  function endedFromOutside(): RunProblem[] {
    uncaught.finish();
    return [...problems, endedProcess(progress.step)];
  }

  return { running: running.promise, stop, fail, ended: runAll(), endedFromOutside };
}
