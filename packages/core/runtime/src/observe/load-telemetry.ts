// Loads the package that sends what the app measures, if somebody has set an address for it.
import { findPackageJSON } from "node:module";
import { dirname, join } from "node:path";
import type { LoadedApp, NumberKind, NumberName, Telemetry } from "@unpublished/contracts";
import { versionIn } from "@unpublished/kernel";

const sender = "@unpublished/frame-telemetry";
/** All packages of the framework share one version. */
const framework = join(import.meta.dirname, "../..");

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

/** In seconds, as the standard for `http.server.request.duration` has them. */
const steps = [0.005, 0.01, 0.025, 0.05, 0.075, 0.1, 0.25, 0.5, 0.75, 1, 2.5, 5, 7.5, 10];
/** More than the methods and codes that one route ever has together. */
const mostOfOneRoute = 100;

const kindsFor = (routes: number): Readonly<Record<NumberName, NumberKind>> => ({
  "http.server.request.duration": {
    ...{ kind: "histogram", unit: "s", steps, mostLabels: (routes + 1) * mostOfOneRoute },
    description: "From the head of a request to the beginning of its answer.",
  },
});

export async function loadTelemetry(
  { telemetry, config }: Pick<LoadedApp, "telemetry" | "config">,
  { release, routes }: { readonly release: string; readonly routes: number },
): Promise<OpenedTelemetry> {
  const target = telemetry?.numbers;
  if (target === undefined) {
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
  const [own, its] = await Promise.all([versionIn(framework), versionIn(dirname(manifest))]);
  if (own !== its) {
    return problem(
      "telemetry.wrong_version",
      `The package ${sender} has another version than the framework.`,
      `install the version ${own} of it, ${orOff}`,
    );
  }
  const { openTelemetry: open } = await import("@unpublished/frame-telemetry");
  return { ok: true, telemetry: open({ app: config.app, release, numbers: { target, kinds: kindsFor(routes) } }) };
}

/** It stands beside the framework, and only if somebody has installed it. */
function whereSenderIs(): string | undefined {
  try {
    return findPackageJSON(sender, import.meta.url);
  } catch {
    return undefined;
  }
}
