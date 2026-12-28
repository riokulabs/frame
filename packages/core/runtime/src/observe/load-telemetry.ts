// Loads the package that sends what the app measures, if somebody has set an address for it.
import { readFile } from "node:fs/promises";
import { findPackageJSON } from "node:module";
import { dirname, join } from "node:path";
import type { LoadedApp, Telemetry, TelemetryStart } from "@unpublished/contracts";
import { versionIn } from "@unpublished/kernel";
import { versionOfFramework } from "./framework.ts";

const sender = "@unpublished/frame-telemetry";

export interface TelemetryProblem {
  readonly code: "telemetry.missing" | "telemetry.wrong_version";
  readonly plugins: [];
  readonly message: string;
  readonly where: [];
  readonly fix: string;
}
export type OpenedTelemetry =
  { readonly ok: true; readonly telemetry?: Telemetry } | { readonly ok: false; readonly problem: TelemetryProblem };

const orOff = "or set core.telemetry to false: APP__CORE__TELEMETRY=false. Then nothing is sent.";
const problem = (code: TelemetryProblem["code"], message: string, fix: string): OpenedTelemetry => ({
  ok: false,
  problem: { code, plugins: [], message, where: [], fix },
});

export async function loadTelemetry(
  { telemetry, config, core, folder }: Pick<LoadedApp, "telemetry" | "config" | "core" | "folder">,
  { release, numbers, traces }: Pick<TelemetryStart, "release" | "numbers" | "traces">,
): Promise<OpenedTelemetry> {
  const [toNumbers, toTraces] = [telemetry?.numbers, telemetry?.traces];
  const hasAddress = toNumbers !== undefined || toTraces !== undefined;
  // Without an address, it can still go to an OpenTelemetry that the app has set up itself.
  if (!hasAddress && (!core.get<boolean>("telemetry") || !(await isNamedBy(folder)))) {
    return { ok: true };
  }
  const manifest = whereSenderIs();
  if (manifest === undefined) {
    return problem(
      "telemetry.missing",
      `An address for what the app measures is set, and the package ${sender} is not there.`,
      `install it with "npm install ${sender}", ${orOff}`,
    );
  }
  const [own, its] = await Promise.all([versionOfFramework(), versionIn(dirname(manifest))]);
  if (own !== its) {
    return problem(
      "telemetry.wrong_version",
      `The package ${sender} has another version than the framework.`,
      `install the version ${own} of it, ${orOff}`,
    );
  }
  let opened: Telemetry;
  try {
    const { openTelemetry: open } = await import("@unpublished/frame-telemetry");
    opened = open({
      ...{ app: config.app, release },
      numbers: { ...numbers, ...(toNumbers && { target: toNumbers }) },
      traces: { ...traces, ...(toTraces && { target: toTraces }) },
    });
  } catch {
    // Such as after an installation that was cut off. The text of the error could hold the address and its key.
    return problem(
      "telemetry.missing",
      `The package ${sender} is there and cannot be loaded.`,
      `install the packages of the app again, ${orOff}`,
    );
  }
  const { wants } = opened;
  return wants.numbers || wants.traces !== "none" ? { ok: true, telemetry: opened } : { ok: true };
}

/** Whether the `package.json` of the app names the package that sends. One that cannot be read names nothing. */
async function isNamedBy(folder: string): Promise<boolean> {
  try {
    const { dependencies = {} } = JSON.parse(await readFile(join(folder, "package.json"), "utf8"));
    return Object.hasOwn(dependencies, sender);
  } catch {
    return false;
  }
}

/** It stands beside the framework, and only if somebody has installed it. */
function whereSenderIs(): string | undefined {
  try {
    return findPackageJSON(sender, import.meta.url);
  } catch {
    return undefined;
  }
}
