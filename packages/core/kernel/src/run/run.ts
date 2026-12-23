// Starts the plugins of a loaded app in order, and stops them in reverse (RFC 11 rules 6 to 17).
import type { AppRun, LoadedApp, RunProblem } from "@unpublished/contracts";
import { refuseCalls } from "../connect.ts";
import { showError } from "../show-error.ts";
import { type Plugin, startPlugin, stopPlugin } from "./plugin-steps.ts";

/** In milliseconds. */
export interface RunLimits {
  /** For the start of one plugin. */
  start: number;
  /** For the stop of one plugin. */
  stop: number;
}

/** Ends no process. `limits` is there for tests. */
export function startApp(app: LoadedApp, limits: Partial<RunLimits> = {}): AppRun {
  const { start, stop }: RunLimits = { start: 10_000, stop: 5_000, ...limits };
  const running = Promise.withResolvers<boolean>();
  const asked = Promise.withResolvers<void>();
  const problems: RunProblem[] = [];
  let isAsked = false;
  const askToStop = () => {
    isAsked = true;
    asked.resolve();
  };

  /** Gives those that are ready. */
  async function startAll(): Promise<Plugin[]> {
    const ready: Plugin[] = [];
    for (const plugin of app.plugins) {
      const problem = await startPlugin(plugin, app.contextOf(plugin.name), start);
      if (problem === undefined) {
        ready.push(plugin);
      } else {
        problems.push(problem);
        askToStop();
      }
      if (isAsked) {
        break;
      }
    }
    return ready;
  }

  async function runAll(): Promise<RunProblem[]> {
    const ready = await startAll();
    running.resolve(!isAsked);
    await asked.promise;
    for (const plugin of ready.reverse()) {
      refuseCalls(app.contextOf, plugin.name);
      const problem = await stopPlugin(plugin, app.contextOf(plugin.name), stop);
      problems.push(...(problem === undefined ? [] : [problem]));
    }
    return problems;
  }

  function fail(error: unknown): void {
    const { text, places } = showError(undefined, error);
    problems.push({
      code: "app.uncaught_error",
      message: `Nobody caught an error.\n${text}`,
      where: places,
      fix: "handle this error where it happens.",
    });
    askToStop();
  }

  return { running: running.promise, stop: askToStop, fail, ended: runAll() };
}
