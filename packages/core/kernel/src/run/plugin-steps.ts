// Starts and stops one plugin (RFC 11 rules 7 to 11, 16 and 17).
import { type LoadedApp, type PluginContext, type RunProblem, safeText } from "@unpublished/contracts";
import { showError } from "../show-error.ts";
import { type Finished, withinTime } from "./time-limit.ts";

export type Plugin = LoadedApp["plugins"][number];

/** Gives the problem, or undefined when the plugin is ready. */
export async function startPlugin(
  { name, code }: Plugin,
  ctx: PluginContext,
  limitMs: number,
): Promise<RunProblem | undefined> {
  const abort = new AbortController();
  const finished = await withinTime(() => code.start?.(ctx, abort.signal), limitMs);
  if (finished.how === "late") {
    abort.abort();
  }
  const shown = safeText(name);
  return problemOf(name, finished, {
    code: "plugin.start_failed",
    failed: `${shown} could not start.`,
    late: `It was not ready in time: ${limitMs} milliseconds.`,
    otherwise: ", or disable it.",
  });
}

export async function stopPlugin(
  { name, code }: Plugin,
  ctx: PluginContext,
  limitMs: number,
): Promise<RunProblem | undefined> {
  const finished = await withinTime(() => code.stop?.(ctx), limitMs);
  return problemOf(name, finished, {
    code: "plugin.stop_failed",
    failed: `${safeText(name)} could not stop.`,
    late: `It had not finished in time: ${limitMs} milliseconds.`,
    otherwise: ".",
  });
}

interface Texts {
  code: RunProblem["code"];
  failed: string;
  late: string;
  /** The end of the sentence that says how to repair it. */
  otherwise: string;
}

function problemOf(plugin: string, finished: Finished, { code, failed, late, otherwise }: Texts) {
  const shown = safeText(plugin);
  if (finished.how === "done") {
    return undefined;
  }
  if (finished.how === "late") {
    const fix = `find out what ${shown} waits for${otherwise}`;
    return { code, plugin, message: `${failed}\n${late}`, where: [shown], fix };
  }
  const { text, places } = showError(plugin, finished.error);
  return {
    code,
    plugin,
    message: `${failed}\n${text}`,
    where: places.length === 0 ? [shown] : places.map((place) => `${shown}: ${place}`),
    fix: `correct what ${shown} says${otherwise}`,
  };
}
