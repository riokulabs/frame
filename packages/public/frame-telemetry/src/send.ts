// Sends the numbers and traces of an app by OpenTelemetry. This package alone knows it: the framework only hands over what it has measured.
import { randomBytes, randomUUID } from "node:crypto";
import { Agent as HttpAgent } from "node:http";
import { Agent as HttpsAgent } from "node:https";
import type { Meter } from "@opentelemetry/api";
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
  EndedTrace,
  NumberLabels,
  NumberName,
  OpenTelemetry,
  Telemetry,
  TelemetryStart,
  TelemetryTarget,
} from "@unpublished/telemetry";
import { flushOwnNumbers, flushOwnTraces, handOver, ownMeter, ownTracer } from "./own-setup.ts";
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
type WithTarget<One extends { readonly target?: TelemetryTarget }> = One & { readonly target: TelemetryTarget };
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
  const [meter, tracer] = [ownMeter(release), ownTracer(release)];
  const ofNumbers = meter
    ? {
        number: quietly(instrumentsOn(meter, numbers.kinds), () => {}),
        close: (ms: number) => within(ms, flushOwnNumbers()),
      }
    : numbers.target && sendNumbers({ ...numbers, target: numbers.target }, about);
  const ofTraces = tracer
    ? {
        trace: quietly(
          (ended: EndedTrace) => handOver(tracer, ended),
          () => traces.onSent(false, 1),
        ),
        close: (ms: number) => within(ms, flushOwnTraces()),
      }
    : traces.target && sendTraces({ ...traces, target: traces.target }, about);
  return {
    wants: {
      numbers: ofNumbers !== undefined,
      traces: tracer !== undefined ? "all" : ofTraces === undefined ? "none" : "chosen",
    },
    number: (...one) => ofNumbers?.number(...one),
    trace: (ended) => ofTraces?.trace(ended),
    async close(milliseconds) {
      await Promise.all([ofNumbers?.close(milliseconds), ofTraces?.close(milliseconds)]);
    },
  };
};

/** The set-up of the app can have code that throws, and no request may notice. */
const quietly =
  <Given extends readonly unknown[]>(work: (...given: Given) => void, failed: () => void) =>
  (...given: Given): void => {
    try {
      work(...given);
    } catch {
      failed();
    }
  };

/** Waits for it, but no longer than that. It never rejects. */
async function within(milliseconds: number, work: Promise<unknown>): Promise<void> {
  const { promise: over, resolve } = Promise.withResolvers<void>();
  const limit = setTimeout(resolve, milliseconds);
  await Promise.race([work, over]).catch(() => {});
  clearTimeout(limit);
}

/** Sends every 5 seconds what has ended since. */
function sendTraces(
  { target, onSent }: WithTarget<TelemetryStart["traces"]>,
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
      // One that is on its way has more time of its own, and nothing breaks it off. So nobody waits for it any longer.
      await within(milliseconds, Promise.all([sendAll(last), sending]));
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

/** Those that somebody tells. The others are asked for. */
const recordedIn = (kinds: TelemetryStart["numbers"]["kinds"]) =>
  Object.entries(kinds).flatMap(([name, kind]) =>
    kind.kind === "histogram" || kind.kind === "counter" ? [{ name, ...kind }] : [],
  );

function sendNumbers(
  { target, kinds, onSent }: WithTarget<TelemetryStart["numbers"]>,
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
  const provider = new MeterProvider({
    resource,
    readers: [
      new PeriodicExportingMetricReader({ exporter, exportIntervalMillis: everyMs, exportTimeoutMillis: longestMs }),
    ],
    views: recordedIn(kinds).map((one) => ({
      instrumentName: one.name,
      ...(one.kind === "histogram" && {
        aggregation: { type: AggregationType.EXPLICIT_BUCKET_HISTOGRAM, options: { boundaries: [...one.steps] } },
      }),
      aggregationCardinalityLimit: one.mostLabels + 1,
    })),
  });
  return {
    number: instrumentsOn(provider.getMeter("frame", release), kinds),
    async close(milliseconds) {
      // An exporter tries again until its own time is over, and that would keep a program alive that has nothing else to do.
      current = exporterWith(milliseconds);
      await provider.shutdown({ timeoutMillis: milliseconds }).catch(() => {});
    },
  };
}

/** Makes each number there, and gives the function that adds to one. */
function instrumentsOn(meter: Meter, kinds: TelemetryStart["numbers"]["kinds"]): Telemetry["number"] {
  type Add = (value: number, labels?: NumberLabels) => void;
  const made = Object.fromEntries(
    recordedIn(kinds).map((one): [string, Add] => {
      const { name, unit, description } = one;
      if (one.kind === "counter") {
        const counter = meter.createCounter(name, { unit, description });
        return [name, (value, labels) => counter.add(value, labels)];
      }
      const histogram = meter.createHistogram(name, {
        unit,
        description,
        advice: { explicitBucketBoundaries: [...one.steps] },
      });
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
  return (name, value, labels) => made[name](value, labels);
}
