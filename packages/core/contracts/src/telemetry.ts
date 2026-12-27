// What the core hands over to the package that sends it. The core knows no tool, and the package knows nothing of the app.
import type { TelemetryTarget } from "./app.ts";

interface AboutNumber {
  readonly unit: string;
  readonly description: string;
}
/** How a number is counted, and what it is measured in. */
export interface HistogramKind extends AboutNumber {
  readonly kind: "histogram";
  /** The upper ends of its steps. */
  readonly steps: readonly number[];
  /** So many combinations of labels it can have. More would be put into one. */
  readonly mostLabels: number;
}
export interface CounterKind extends AboutNumber {
  readonly kind: "counter";
  readonly mostLabels: number;
}
/**
 * Asked for right before each sending: how it stands now, or how much it is since the start. Nothing: nobody can say it now, and
 * it is left out.
 */
export interface AskedKind extends AboutNumber {
  readonly kind: "gauge" | "total";
  readonly now: () => Promise<number | undefined>;
}
export type NumberKind = HistogramKind | CounterKind | AskedKind;
/** Those that somebody tells. The others are asked for. */
export type NumberName =
  | "http.server.request.duration"
  | "fw.action.duration"
  | "fw.job.duration"
  | "fw.measure.duration"
  | "fw.db.pool.wait"
  | "fw.db.transaction.retries"
  | "fw.eventloop.delay"
  | "fw.http.refused";
export type AskedName = "fw.job.oldest_age" | "fw.db.pool.waiting" | "fw.log.dropped";
export type NumberLabels = Readonly<Record<string, string | number>>;

export interface TelemetryStart {
  /** The name of the app and its release. Nothing else about the process goes along. */
  readonly app: string;
  readonly release: string;
  readonly numbers: {
    readonly target: TelemetryTarget;
    readonly kinds: Readonly<Record<NumberName, HistogramKind | CounterKind> & Record<AskedName, AskedKind>>;
    /** Called after each sending. It gives no reason: that could hold the key. */
    readonly onSent: (isSent: boolean) => void;
  };
}
export interface Telemetry {
  /** Adds to a counter, and one more value to a histogram. It never throws, and nobody waits for it. */
  number(name: NumberName, value: number, labels?: NumberLabels): void;
  /** Sends what is left, within so many milliseconds. It never rejects. */
  close(milliseconds: number): Promise<void>;
}
/** What the package gives to the core under the name `openTelemetry`. */
export type OpenTelemetry = (start: TelemetryStart) => Telemetry;
