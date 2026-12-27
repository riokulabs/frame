// What a trace keeps of a request that does very much, or whose code goes on after its end.
import assert from "node:assert/strict";
import { test } from "node:test";
import { inTrace, partOf, Trace } from "../../src/trace/trace.ts";

test("S-057.3 a trace has 200 parts at most and counts the others, and what ends after it ends with it", async () => {
  const trace = new Trace({ kind: "request", name: "request" });
  const late = Promise.withResolvers<void>();
  const wait = { kind: "action", name: "ticket.close" } as const;
  const code = () => "error";
  const running = inTrace(trace, async () => {
    for (let count = 0; count < 300; count += 1) {
      await partOf(
        { kind: "measure", name: "mail" },
        async () => {},
        () => ({}),
        code,
      );
    }
  });
  await running;
  assert.deepEqual([trace.end().length, trace.leftOut], [200, 101]);

  const other = new Trace({ kind: "request", name: "request" });
  const goesOn = inTrace(other, () =>
    partOf(
      wait,
      () => late.promise,
      () => ({}),
      code,
    ),
  );
  other.stop();
  const [whole, inner, ...more] = other.end({ name: "GET /tickets" });
  assert.deepEqual([whole?.name, inner?.name, inner?.parent, more.length], ["GET /tickets", "ticket.close", 0, 0]);
  assert.ok(
    inner !== undefined && whole !== undefined && inner.startedAt + inner.ms <= whole.startedAt + whole.ms + 0.001,
  );
  late.resolve();
  await goesOn;
});
