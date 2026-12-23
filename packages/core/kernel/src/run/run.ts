// Starts the plugins of a loaded app in order, and stops them in reverse, each within its time (RFC 11 rules 6 to 25).
import type { AppRun, LoadedApp, RunProblem } from "@unpublished/contracts";
import { refuseCalls } from "../connect.ts";
import { notAsked, type Plugin, startPlugin, stopPlugin } from "./plugin-steps.ts";
import { StopClock } from "./stop-clock.ts";
import { UncaughtErrors } from "./uncaught-errors.ts";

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

/** Ends no process. `changes` is there for tests. */
export function startApp(app: LoadedApp, changes: Partial<RunLimits> = {}): AppRun {
  const limits = { ...defaults, ...changes };
  const running = Promise.withResolvers<boolean>();
  const clock = new StopClock();
  const problems: RunProblem[] = [];
  /** The plugins that a stop has waited for. */
  const slow: string[] = [];
  const uncaught = new UncaughtErrors();

  /** Gives those that are ready. */
  async function startAll(): Promise<Plugin[]> {
    const ready: Plugin[] = [];
    for (const plugin of app.plugins) {
      const { isReady, problem } = await startPlugin(plugin, app.contextOf(plugin.name), limits.start, clock);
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

  async function stopAll(ready: readonly Plugin[]): Promise<void> {
    for (const plugin of ready.toReversed()) {
      const hasStop = plugin.code.stop !== undefined;
      if (clock.isOver) {
        problems.push(...(hasStop ? [notAsked(plugin, slow)] : []));
        continue;
      }
      refuseCalls(app.contextOf, plugin.name);
      if (hasStop) {
        slow.push(plugin.name);
        const problem = await stopPlugin(plugin, app.contextOf(plugin.name), limits.stop, clock);
        problems.push(...(problem === undefined ? [] : [problem]));
      }
    }
  }

  async function runAll(): Promise<RunProblem[]> {
    const ready = await startAll();
    running.resolve(!clock.isAsked);
    await clock.asked;
    await stopAll(ready);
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

  return { running: running.promise, stop, fail, ended: runAll() };
}
