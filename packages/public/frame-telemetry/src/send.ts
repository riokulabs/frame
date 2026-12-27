// Sends the numbers of an app by OpenTelemetry. This package alone knows it: the framework only hands over what it has measured.
import { randomUUID } from "node:crypto";
import type { Histogram } from "@opentelemetry/api";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-proto";
import { detectResources, envDetector, resourceFromAttributes } from "@opentelemetry/resources";
import {
  AggregationType,
  MeterProvider,
  PeriodicExportingMetricReader,
  type PushMetricExporter,
} from "@opentelemetry/sdk-metrics";
import type { NumberName, OpenTelemetry } from "@unpublished/telemetry";

const everyMs = 60_000;
const longestMs = 10_000;

export const openTelemetry: OpenTelemetry = ({ app, release, numbers: { target, kinds } }) => {
  const exporterWith = (timeoutMillis: number) =>
    new OTLPMetricExporter({
      url: target.url.reveal(),
      headers: Object.fromEntries(Object.entries(target.headers).map(([name, value]) => [name, value.reveal()])),
      timeoutMillis,
    });
  const usual = exporterWith(longestMs);
  let current = usual;
  const exporter: PushMetricExporter = {
    export: (metrics, done) => current.export(metrics, done),
    selectAggregationTemporality: (kind) => usual.selectAggregationTemporality(kind),
    forceFlush: () => current.forceFlush(),
    shutdown: () => current.shutdown(),
  };
  const named = Object.entries(kinds);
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
    views: named.map(([instrumentName, { steps, mostLabels }]) => ({
      instrumentName,
      aggregation: { type: AggregationType.EXPLICIT_BUCKET_HISTOGRAM, options: { boundaries: [...steps] } },
      aggregationCardinalityLimit: mostLabels + 1,
    })),
  });
  const meter = provider.getMeter("frame", release);
  const made = Object.fromEntries(
    named.map(([name, { unit, description }]) => [name, meter.createHistogram(name, { unit, description })]),
  ) as Record<NumberName, Histogram>;
  return {
    number: (name, value, labels) => made[name].record(value, labels),
    async close(milliseconds) {
      // An exporter tries again until its own time is over, and that would keep a program alive that has nothing else to do.
      current = exporterWith(milliseconds);
      await provider.shutdown({ timeoutMillis: milliseconds }).catch(() => {});
    },
  };
};
