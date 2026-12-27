// An app that has set up OpenTelemetry itself. It counts for the whole process, so this test has a file of its own.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { type Context, createNoopMeter, metrics, type Span, type SpanOptions, trace } from "@opentelemetry/api";
import { openTelemetry } from "@unpublished/frame-telemetry";

test("with an OpenTelemetry of the app, all of it arrives there once, and nothing goes to the address", async (t) => {
  let sendings = 0;
  const collector = createServer((_, response) => {
    sendings += 1;
    response.end();
  });
  await once(collector.listen(0, "127.0.0.1"), "listening");
  t.after(() => collector.close());
  const got: (string | number)[][] = [];
  const spanOf = (name: string, { links = [], attributes }: SpanOptions, parent: Context): Span => {
    if (name === "broken") {
      throw new Error("The code of the app fails here.");
    }
    const spanId = String(got.length);
    got.push([name, trace.getSpanContext(parent)?.spanId ?? "none", links.length, String(attributes?.["fw.request"])]);
    const context = { traceId: "f".repeat(32), spanId, traceFlags: 1 };
    return Object.assign(trace.wrapSpanContext(context), {
      end: (at: unknown) => {
        got.push(["end", spanId, String(at)]);
      },
    });
  };
  const reports: [boolean, number][] = [];
  let flushed = 0;
  const tracer = {
    startSpan: (name: string, options: SpanOptions, parent: Context) => spanOf(name, options, parent),
    startActiveSpan: () => assert.fail(),
  };
  const forceFlush = async () => {
    flushed += 1;
  };
  // As the copy of `api` that the app has: another class than ours, around what the app has set up.
  const foreign = { getDelegate: () => ({ forceFlush }), getDelegateTracer: () => tracer, getTracer: () => tracer };
  Object.assign(globalThis, { [Symbol.for("opentelemetry.js.api.1")]: { version: "1.10.0", trace: foreign } });
  const meter = Object.assign(Object.create(createNoopMeter()), {
    createCounter: (name: string) => ({ add: (value: number) => got.push([name, value]) }),
  });
  metrics.setGlobalMeterProvider(Object.assign({ getMeter: () => meter }, { forceFlush }));
  const target = {
    url: { reveal: () => `http://127.0.0.1:${(collector.address() as AddressInfo).port}` },
    headers: {},
  };
  const about = { unit: "1", description: "A test" };
  const kinds = { "fw.http.refused": { ...about, kind: "counter", mostLabels: 1 } } as const;
  const telemetry = openTelemetry({
    app: "helpdesk",
    release: "1.0.0",
    numbers: { target, kinds: kinds as never, onSent: () => {} },
    traces: { target, onSent: (...round) => reports.push(round) },
  });
  assert.deepEqual(telemetry.wants, { numbers: true, traces: "all" });
  telemetry.number("fw.http.refused", 1);
  const number = "a".repeat(32);
  const part = { startedAt: 1_000, ms: 500, values: { "fw.request": number } } as const;
  telemetry.trace({
    number,
    links: [{ trace: "b".repeat(32), part: "c".repeat(16) }, { trace: "d".repeat(32) }],
    parts: [
      { ...part, kind: "request", name: "GET /tickets" },
      { ...part, kind: "measure", name: "mail", parent: 0, ms: 100 },
    ],
    matters: false,
  });
  telemetry.trace({ number, links: [], parts: [{ ...part, kind: "request", name: "broken" }], matters: false });
  await telemetry.close(1_000);
  assert.deepEqual(got, [
    ["fw.http.refused", 1],
    ["GET /tickets", "none", 1, number], // Its second link leads to a number that is another one there.
    ["mail", "1", 0, number],
    ["end", "2", "1,100000000"],
    ["end", "1", "1,500000000"],
  ]);
  assert.deepEqual([sendings, flushed, reports], [0, 2, [[false, 1]]]);
});
