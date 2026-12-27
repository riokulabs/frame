// Loads the package that sends what the app measures, if somebody has set an address for it.
import { findPackageJSON } from "node:module";
import { dirname } from "node:path";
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
  { telemetry, config }: Pick<LoadedApp, "telemetry" | "config">,
  {
    release,
    onTracesSent,
    ...counted
  }: Pick<TelemetryStart, "release"> &
    Pick<NonNullable<TelemetryStart["numbers"]>, "kinds" | "onSent"> & {
      readonly onTracesSent: NonNullable<TelemetryStart["traces"]>["onSent"];
    },
): Promise<OpenedTelemetry> {
  const { numbers, traces } = telemetry ?? {};
  if (numbers === undefined && traces === undefined) {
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
  const { openTelemetry: open } = await import("@unpublished/frame-telemetry");
  const start: TelemetryStart = {
    ...{ app: config.app, release },
    ...(numbers && { numbers: { target: numbers, ...counted } }),
    ...(traces && { traces: { target: traces, onSent: onTracesSent } }),
  };
  return { ok: true, telemetry: open(start) };
}

/** It stands beside the framework, and only if somebody has installed it. */
function whereSenderIs(): string | undefined {
  try {
    return findPackageJSON(sender, import.meta.url);
  } catch {
    return undefined;
  }
}
