// What the core hands over to the package that sends it. The core knows no tool, and the package knows nothing of the app.
import type { TelemetryTarget } from "./app.ts";

/** How a number is counted, and what it is measured in. */
export interface NumberKind {
  readonly kind: "histogram";
  readonly unit: string;
  readonly description: string;
  /** The upper ends of its steps. */
  readonly steps: readonly number[];
  /** So many combinations of labels it can have. More would be put into one. */
  readonly mostLabels: number;
}
export type NumberName = "http.server.request.duration";
export type NumberLabels = Readonly<Record<string, string | number>>;

export interface TelemetryStart {
  /** The name of the app and its release. Nothing else about the process goes along. */
  readonly app: string;
  readonly release: string;
  readonly numbers: { readonly target: TelemetryTarget; readonly kinds: Readonly<Record<NumberName, NumberKind>> };
}
export interface Telemetry {
  /** It never throws, and nobody waits for it. */
  number(name: NumberName, value: number, labels: NumberLabels): void;
  /** Sends what is left, within so many milliseconds. It never rejects. */
  close(milliseconds: number): Promise<void>;
}
/** What the package gives to the core under the name `openTelemetry`. */
export type OpenTelemetry = (start: TelemetryStart) => Telemetry;
