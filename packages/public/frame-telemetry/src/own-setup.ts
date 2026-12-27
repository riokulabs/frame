// An app can set up OpenTelemetry itself before it starts, for example with `node --import`. Then what the framework has measured
// goes there, with the tools, the choice of traces and the numbers of traces that it has.
import {
  type Context,
  createNoopMeter,
  type Meter,
  metrics,
  type ProxyTracerProvider,
  ROOT_CONTEXT,
  SpanStatusCode,
  type Tracer,
  trace,
} from "@opentelemetry/api";
import type { EndedTrace } from "@unpublished/telemetry";
import { attributesOf, contextOf, kindOf, timeOf } from "./spans.ts";

const name = "frame";

/** Nothing if the app has set up none. */
export function ownMeter(release: string): Meter | undefined {
  const meter = metrics.getMeter(name, release);
  return meter === createNoopMeter() ? undefined : meter;
}
export function ownTracer(release: string): Tracer | undefined {
  const provider = trace.getTracerProvider();
  return isProxy(provider) ? provider.getDelegateTracer(name, release) : provider.getTracer(name, release);
}
/** The app has its own copy of the package `api`, and so another class of the same name. `instanceof` would not know it. */
const isProxy = (provider: object): provider is ProxyTracerProvider =>
  "getDelegateTracer" in provider && "getDelegate" in provider;

/**
 * All of it is over already, so each part gets its times from here. The number of the trace is another one there. So a link to a
 * request of ours would lead nowhere, and only that of another program goes along.
 */
export function handOver(tracer: Tracer, { links, parts }: EndedTrace): void {
  const open: Context[] = [];
  const spans = parts.map((part, place) => {
    const parent = part.parent === undefined ? ROOT_CONTEXT : (open[part.parent] ?? ROOT_CONTEXT);
    const span = tracer.startSpan(
      part.name,
      {
        kind: kindOf(part),
        startTime: timeOf(part.startedAt),
        attributes: attributesOf(part),
        links:
          place === 0
            ? links.flatMap(({ trace: number, part: id }) =>
                id === undefined ? [] : [{ context: contextOf(number, id) }],
              )
            : [],
      },
      parent,
    );
    open.push(trace.setSpan(parent, span));
    if (part.failed !== undefined) {
      span.setStatus({ code: SpanStatusCode.ERROR });
    }
    return () => span.end(timeOf(part.startedAt + part.ms));
  });
  for (const end of spans.toReversed()) {
    end();
  }
}

/** Asks the set-up of the app to send what waits there. Not each one can. */
async function flush(provider: object): Promise<void> {
  if ("forceFlush" in provider && typeof provider.forceFlush === "function") {
    await provider.forceFlush();
  }
}
export const flushOwnNumbers = (): Promise<void> => flush(metrics.getMeterProvider());
export function flushOwnTraces(): Promise<void> {
  const provider = trace.getTracerProvider();
  return flush(isProxy(provider) ? provider.getDelegate() : provider);
}
