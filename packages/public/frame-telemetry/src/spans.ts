// Gives the traces of an app the form of OpenTelemetry, and sends them. No tracer runs beside the app: the framework has measured
// everything already.
import { type HrTime, type SpanContext, SpanKind, SpanStatusCode, TraceFlags } from "@opentelemetry/api";
import type { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-proto";
import type { EndedPart, EndedTrace } from "@unpublished/telemetry";

type Span = Parameters<OTLPTraceExporter["export"]>[0][number];
export type AboutApp = Pick<Span, "resource" | "instrumentationScope">;

export const contextOf = (traceId: string, spanId: string): SpanContext => ({
  traceId,
  spanId,
  traceFlags: TraceFlags.SAMPLED,
});
/** Known from the number alone, so a job can point to the request that promised it. */
const firstIn = (number: string) => number.slice(16);
const kinds: Partial<Record<EndedPart["kind"], SpanKind>> = {
  request: SpanKind.SERVER,
  job: SpanKind.CONSUMER,
  statement: SpanKind.CLIENT,
};

export function timeOf(ms: number): HrTime {
  const seconds = Math.floor(ms / 1_000);
  return [seconds, Math.round((ms - seconds * 1_000) * 1_000_000)];
}

export const kindOf = ({ kind }: EndedPart): SpanKind => kinds[kind] ?? SpanKind.INTERNAL;
export const attributesOf = ({ values, failed }: EndedPart) => ({
  ...values,
  ...(failed !== undefined && { "error.type": failed }),
});

/** `newId` gives 16 hexadecimal digits. */
export function spansOf({ number, links, parts }: EndedTrace, about: AboutApp, newId: () => string): Span[] {
  const contexts = parts.map((_, place) => contextOf(number, place === 0 ? firstIn(number) : newId()));
  return parts.map((part, place): Span => {
    const context = contexts[place] ?? contextOf(number, newId());
    const parent = part.parent === undefined ? undefined : contexts[part.parent];
    return {
      name: part.name,
      kind: kindOf(part),
      spanContext: () => context,
      ...(parent && { parentSpanContext: parent }),
      startTime: timeOf(part.startedAt),
      endTime: timeOf(part.startedAt + part.ms),
      duration: timeOf(part.ms),
      status: { code: part.failed === undefined ? SpanStatusCode.UNSET : SpanStatusCode.ERROR },
      attributes: attributesOf(part),
      links:
        place === 0 ? links.map((link) => ({ context: contextOf(link.trace, link.part ?? firstIn(link.trace)) })) : [],
      events: [],
      ended: true,
      droppedAttributesCount: 0,
      droppedEventsCount: 0,
      droppedLinksCount: 0,
      ...about,
    };
  });
}
