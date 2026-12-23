// Starts and stops one plugin (RFC 11 rules 7 to 11, 16 to 21).
import { type LoadedApp, type PluginContext, type Resolution, type RunProblem, safeText } from "@unpublished/contracts";
import type { ShownError } from "../show-error.ts";
import type { StopClock } from "./stop-clock.ts";
import { type Finished, withinTime } from "./time-limit.ts";

export type Plugin = LoadedApp["plugins"][number];

/** What a report shows of what was thrown. `plugin` is absent when nobody knows who threw it. */
export type Show = (plugin: string | undefined, thrown: unknown) => ShownError;

/** What a plugin is doing now. */
export interface Step {
  plugin: string;
  doing: "start" | "stop";
}

export interface Started {
  isReady: boolean;
  problem?: RunProblem;
}

export async function startPlugin(
  { name, code }: Plugin,
  ctx: PluginContext,
  limitMs: number,
  clock: StopClock,
  show: Show,
): Promise<Started> {
  const abort = new AbortController();
  let isStarting = true;
  clock.asked.then(() => {
    if (isStarting) {
      abort.abort();
    }
  });
  const finished = await withinTime(() => code.start?.(ctx, abort.signal), limitMs, clock);
  isStarting = false;
  if (finished.how === "done") {
    return { isReady: true };
  }
  if (finished.how === "threw" && clock.isAsked) {
    return { isReady: false }; // It gave up, as it was asked to.
  }
  if (finished.how === "late") {
    abort.abort();
  }
  const problem = problemOf(
    name,
    finished,
    {
      code: "plugin.start_failed",
      failed: couldNotStart(name),
      late: `It was not ready in time: ${limitMs} milliseconds.`,
      cutOff: "It was not ready when the stop ended.",
      otherwise: ", or disable it.",
    },
    show,
  );
  return { isReady: false, problem };
}

const couldNotStart = (plugin: string) => `${safeText(plugin)} could not start.`;

/**
 * A service can lack a method that others call, and only its provider can repair that. The report names the caller, so
 * this adds each plugin that it uses. Which of them it was, the error does not say.
 */
export function orItsProvider(problem: RunProblem, plugin: string, { needs, capabilities }: Resolution): RunProblem {
  const needed = new Set(needs.filter((need) => need.plugin === plugin).map(({ capability }) => capability));
  const providers = capabilities
    .filter(({ name, provider }) => needed.has(name) && provider !== plugin)
    .map(({ name, provider }) => `${safeText(provider)} (${safeText(name)})`);
  return providers.length === 0 || !/ is not a function$/mu.test(problem.message)
    ? problem
    : {
        ...problem,
        fix: `${problem.fix} If the function should come from another plugin, correct that one: ${providers.join(", ")}.`,
      };
}

const wholeStopOver = "the time for the whole stop was over.";
const couldNotStop = (plugin: string) => `${safeText(plugin)} could not stop.`;

export async function stopPlugin(
  { name, code }: Plugin,
  ctx: PluginContext,
  limitMs: number,
  clock: StopClock,
  show: Show,
): Promise<RunProblem | undefined> {
  const finished = await withinTime(() => code.stop?.(ctx), limitMs, clock);
  return finished.how === "done"
    ? undefined
    : problemOf(
        name,
        finished,
        {
          code: "plugin.stop_failed",
          failed: couldNotStop(name),
          late: `It had not finished in time: ${limitMs} milliseconds.`,
          cutOff: `It had not finished in time: ${wholeStopOver}`,
          otherwise: ".",
        },
        show,
      );
}

/** `slow` are the plugins that the stop waited for. */
export function notAsked({ name }: Plugin, slow: readonly string[]): RunProblem {
  return {
    code: "plugin.stop_failed",
    plugin: name,
    message: `${couldNotStop(name)}\nIt was not asked: ${wholeStopOver}`,
    where: [safeText(name)],
    fix:
      slow.length === 0
        ? "ask only once, and wait for the end."
        : `find out what took the time in ${slow.map(safeText).join(", ")}.`,
  };
}

/**
 * Something other than `runApp` ended the process (rule 38). Nobody knows what: also while one plugin starts, it can be a
 * timer of another one. So `step` is only named, and not as the cause.
 */
export function endedProcess(step?: Step): RunProblem {
  const ended = "Something ended the process. Any code in it can have done that.";
  const during =
    step && `At that moment, ${safeText(step.plugin)} was ${step.doing === "start" ? "starting" : "being stopped"}.`;
  return {
    code: "app.uncaught_error",
    message: during === undefined ? ended : `${ended}\n${during}`,
    where: [],
    fix: "look for process.exit() in the app and in every plugin, and take it out.",
  };
}

interface Texts {
  code: RunProblem["code"];
  failed: string;
  late: string;
  cutOff: string;
  /** The end of the sentence that says how to repair it. */
  otherwise: string;
}

function problemOf(
  plugin: string,
  finished: Exclude<Finished, { how: "done" }>,
  { code, failed, late, cutOff, otherwise }: Texts,
  show: Show,
): RunProblem {
  const shown = safeText(plugin);
  if (finished.how !== "threw") {
    const reason = finished.how === "late" ? late : cutOff;
    const fix = `find out what ${shown} waits for${otherwise}`;
    return { code, plugin, message: `${failed}\n${reason}`, where: [shown], fix };
  }
  const { text, places, fix = `correct what ${shown} says${otherwise}` } = show(plugin, finished.error);
  return {
    code,
    plugin,
    message: `${failed}\n${text}`,
    where: places.length === 0 ? [shown] : places.map((place) => `${shown}: ${place}`),
    fix,
  };
}
