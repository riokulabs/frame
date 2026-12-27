// Sends the numbers and traces of an app by OpenTelemetry. This package alone knows it: the framework only hands over what it has measured.
import { randomBytes, randomUUID } from "node:crypto";
import { Agent as HttpAgent } from "node:http";
import { Agent as HttpsAgent } from "node:https";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-proto";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-proto";
import { detectResources, envDetector, type Resource, resourceFromAttributes } from "@opentelemetry/resources";
import {
  AggregationType,
  MeterProvider,
  PeriodicExportingMetricReader,
  type PushMetricExporter,
} from "@opentelemetry/sdk-metrics";
import type {
  NumberLabels,
  NumberName,
  OpenTelemetry,
  Telemetry,
  TelemetryStart,
  TelemetryTarget,
} from "@unpublished/telemetry";
import { spansOf } from "./spans.ts";
import { WaitingTraces } from "./waiting.ts";

const everyMs = 60_000;
const tracesEveryMs = 5_000;
const longestMs = 10_000;
/** What OpenTelemetry says of a sending that arrived. */
const sent = 0;

/** What everything that this process sends is about. */
interface About {
  readonly release: string;
  readonly resource: Resource;
}
const addressOf = ({ url, headers }: TelemetryTarget) => ({
  url: url.reveal(),
  headers: Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, value.reveal()])),
});

export const openTelemetry: OpenTelemetry = ({ app, release, numbers, traces }) => {
  const about: About = {
    release,
    // The packages would find out more by themselves, such as the command with its arguments. What the operator has written
    // into OTEL_RESOURCE_ATTRIBUTES goes along too, and wins.
    // Another ID for each process, made up here: otherwise a collector takes the numbers of two for those of one.
    resource: resourceFromAttributes({
      "service.name": app,
      "service.version": release,
      "service.instance.id": randomUUID(),
    }).merge(detectResources({ detectors: [envDetector] })),
  };
  const ofNumbers = numbers && sendNumbers(numbers, about);
  const ofTraces = traces && sendTraces(traces, about);
  return {
    number: (...one) => ofNumbers?.number(...one),
    trace: (ended) => ofTraces?.trace(ended),
    async close(milliseconds) {
      await Promise.all([ofNumbers?.close(milliseconds), ofTraces?.close(milliseconds)]);
    },
  };
};

/** Sends every 5 seconds what has ended since. */
function sendTraces(
  { target, onSent }: NonNullable<TelemetryStart["traces"]>,
  { release, resource }: About,
): Pick<Telemetry, "trace" | "close"> {
  const agent = target.url.reveal().startsWith("https:") ? new HttpsAgent() : new HttpAgent();
  const exporterWith = (timeoutMillis: number) =>
    new OTLPTraceExporter({ ...addressOf(target), timeoutMillis, httpAgentOptions: () => agent });
  const usual = exporterWith(longestMs);
  const app = { resource, instrumentationScope: { name: "frame", version: release } };
  const waiting = new WaitingTraces();
  let isOver = false;
  /** At the end of a round. After the end of the app, all was reported already. */
  const report = (isSent: boolean) => {
    if (!isOver) {
      onSent(isSent, waiting.lost());
    }
  };
  /**
   * All that waits now, one sending after the other, until one does not arrive. What comes meanwhile is for the next round, or an
   * app with much to do would send without a pause.
   */
  const sendAll = async (exporter: OTLPTraceExporter) => {
    let [left, isSent] = [waiting.size, true];
    if (left === 0) {
      return;
    }
    while (left > 0 && isSent && !isOver) {
      const traces = waiting.next();
      if (traces.length === 0) {
        break; // The last round of the app has taken them.
      }
      left -= traces.length;
      const spans = traces.flatMap((ended) => spansOf(ended, app, () => randomBytes(8).toString("hex")));
      isSent = await new Promise<boolean>((resolve) => {
        exporter.export(spans, ({ code }) => resolve(code === sent));
      });
      waiting.done(traces, isSent);
    }
    report(isSent);
  };
  let sending: Promise<void> | undefined;
  const timer = setInterval(() => {
    // While the tool does not answer, the next sending waits: each one that is on its way takes memory.
    sending ??= sendAll(usual).finally(() => {
      sending = undefined;
    });
  }, tracesEveryMs).unref();
  return {
    trace: (ended) => waiting.add(ended),
    async close(milliseconds) {
      clearInterval(timer);
      const last = exporterWith(milliseconds);
      const all = Promise.all([sendAll(last), sending]);
      // One that is on its way has more time of its own, and nothing breaks it off. So nobody waits for it any longer.
      const { promise: over, resolve } = Promise.withResolvers<void>();
      const limit = setTimeout(resolve, milliseconds);
      await Promise.race([all, over]);
      clearTimeout(limit);
      isOver = true;
      const lost = waiting.giveUp();
      if (lost > 0) {
        onSent(false, lost);
      }
      for (const socket of Object.values(agent.sockets).flatMap((sockets) => sockets ?? [])) {
        socket.unref(); // It does not keep a program alive that has nothing else to do.
      }
    },
  };
}

function sendNumbers(
  { target, kinds, onSent }: NonNullable<TelemetryStart["numbers"]>,
  { release, resource }: About,
): Pick<Telemetry, "number" | "close"> {
  const exporterWith = (timeoutMillis: number) =>
    new OTLPMetricExporter({
      ...addressOf(target),
      timeoutMillis,
    });
  const usual = exporterWith(longestMs);
  let current = usual;
  const exporter: PushMetricExporter = {
    export: (metrics, done) =>
      current.export(metrics, (result) => {
        onSent(result.code === sent);
        done(result);
      }),
    selectAggregationTemporality: (kind) => usual.selectAggregationTemporality(kind),
    forceFlush: () => current.forceFlush(),
    shutdown: () => current.shutdown(),
  };
  const recorded = Object.entries(kinds).flatMap(([name, kind]) =>
    kind.kind === "histogram" || kind.kind === "counter" ? [{ name, ...kind }] : [],
  );
  const provider = new MeterProvider({
    resource,
    readers: [
      new PeriodicExportingMetricReader({ exporter, exportIntervalMillis: everyMs, exportTimeoutMillis: longestMs }),
    ],
    views: recorded.map((one) => ({
      instrumentName: one.name,
      ...(one.kind === "histogram" && {
        aggregation: { type: AggregationType.EXPLICIT_BUCKET_HISTOGRAM, options: { boundaries: [...one.steps] } },
      }),
      aggregationCardinalityLimit: one.mostLabels + 1,
    })),
  });
  const meter = provider.getMeter("frame", release);
  type Add = (value: number, labels?: NumberLabels) => void;
  const made = Object.fromEntries(
    recorded.map(({ name, kind, unit, description }): [string, Add] => {
      if (kind === "counter") {
        const counter = meter.createCounter(name, { unit, description });
        return [name, (value, labels) => counter.add(value, labels)];
      }
      const histogram = meter.createHistogram(name, { unit, description });
      return [name, (value, labels) => histogram.record(value, labels)];
    }),
  ) as Record<NumberName, Add>;
  for (const [name, kind] of Object.entries(kinds)) {
    if (kind.kind === "gauge" || kind.kind === "total") {
      const { unit, description, now } = kind;
      const about = { unit, description };
      const asked =
        kind.kind === "gauge" ? meter.createObservableGauge(name, about) : meter.createObservableCounter(name, about);
      asked.addCallback(async (result) => {
        const value = await now();
        if (value !== undefined) {
          result.observe(value);
        }
      });
    }
  }
  return {
    number: (name, value, labels) => made[name](value, labels),
    async close(milliseconds) {
      // An exporter tries again until its own time is over, and that would keep a program alive that has nothing else to do.
      current = exporterWith(milliseconds);
      await provider.shutdown({ timeoutMillis: milliseconds }).catch(() => {});
    },
  };
}
