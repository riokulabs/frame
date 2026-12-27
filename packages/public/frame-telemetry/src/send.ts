// Sends the numbers of an app by OpenTelemetry. This package alone knows it: the framework only hands over what it has measured.
import { randomUUID } from "node:crypto";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-proto";
import { detectResources, envDetector, resourceFromAttributes } from "@opentelemetry/resources";
import {
  AggregationType,
  MeterProvider,
  PeriodicExportingMetricReader,
  type PushMetricExporter,
} from "@opentelemetry/sdk-metrics";
import type { NumberLabels, NumberName, OpenTelemetry } from "@unpublished/telemetry";

const everyMs = 60_000;
const longestMs = 10_000;
/** What OpenTelemetry says of a sending that arrived. */
const sent = 0;

export const openTelemetry: OpenTelemetry = ({ app, release, numbers: { target, kinds, onSent } }) => {
  const exporterWith = (timeoutMillis: number) =>
    new OTLPMetricExporter({
      url: target.url.reveal(),
      headers: Object.fromEntries(Object.entries(target.headers).map(([name, value]) => [name, value.reveal()])),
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
    // The packages would find out more by themselves, such as the command with its arguments. What the operator has written into
    // OTEL_RESOURCE_ATTRIBUTES goes along too, and wins.
    // Another ID for each process, made up here: otherwise a collector takes the numbers of two for those of one.
    resource: resourceFromAttributes({
      "service.name": app,
      "service.version": release,
      "service.instance.id": randomUUID(),
    }).merge(detectResources({ detectors: [envDetector] })),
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
};
