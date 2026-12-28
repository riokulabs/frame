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

export type PartKind = "request" | "action" | "transaction" | "statement" | "waiting" | "job" | "command" | "measure";
export type PartValues = Readonly<Record<string, string | number | boolean>>;
/** One part of a request, a job or a command. */
export interface EndedPart {
  readonly kind: PartKind;
  readonly name: string;
  /** Its place among the parts. Absent: it is the whole. */
  readonly parent?: number;
  /** In milliseconds since 1970, with a fraction. */
  readonly startedAt: number;
  readonly ms: number;
  /** A code. */
  readonly failed?: string;
  readonly values: PartValues;
}
export interface TraceLink {
  /** Of 32 hexadecimal digits. */
  readonly trace: string;
  /** Of 16. Absent: its first part. */
  readonly part?: string;
}
export interface EndedTrace {
  /** Of 32 hexadecimal digits. */
  readonly number: string;
  readonly links: readonly TraceLink[];
  /** The first is the whole. */
  readonly parts: readonly EndedPart[];
  /** It failed by our fault or was slow, so it goes before the others if there is no room for all. */
  readonly matters: boolean;
}

export interface TelemetryStart {
  /** The name of the app and its release. Nothing else about the process goes along. */
  readonly app: string;
  readonly release: string;
  readonly numbers: {
    /** Nothing if nobody has set an address for them. */
    readonly target?: TelemetryTarget;
    readonly kinds: Readonly<Record<NumberName, HistogramKind | CounterKind> & Record<AskedName, AskedKind>>;
    /** Called after each sending. It gives no reason: that could hold the key. */
    readonly onSent: (isSent: boolean) => void;
  };
  readonly traces: {
    readonly target?: TelemetryTarget;
    /** Called every 5 seconds, if something was sent. `lost`: so many traces were dropped since the last call, also for want of room. */
    readonly onSent: (isSent: boolean, lost: number) => void;
  };
}
export interface Telemetry {
  /** `all`: the app has set up OpenTelemetry itself, and that decides which traces are kept. */
  readonly wants: { readonly numbers: boolean; readonly traces: "none" | "chosen" | "all" };
  /** Adds to a counter, and one more value to a histogram. It never throws, and nobody waits for it. */
  number(name: NumberName, value: number, labels?: NumberLabels): void;
  /** Nothing happens if `wants` says so. */
  trace(ended: EndedTrace): void;
  /** Sends what is left, within so many milliseconds. It never rejects. */
  close(milliseconds: number): Promise<void>;
}
/** What the package gives to the core under the name `openTelemetry`. */
export type OpenTelemetry = (start: TelemetryStart) => Telemetry;
