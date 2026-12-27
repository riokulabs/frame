import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { type TestContext, test } from "node:test";
import { openTelemetry } from "@unpublished/frame-telemetry";
import { numbersIn } from "../../../../tests/shared/numbers-sent.ts";

async function serverWith(t: TestContext, answer: RequestListener): Promise<string> {
  const server = createServer(answer);
  await once(server.listen(0, "127.0.0.1"), "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
type Kinds = NonNullable<Parameters<typeof openTelemetry>[0]["numbers"]>["kinds"];
/** An app gives all of them. */
const kindsOf = (some: Partial<Kinds>) => some as Kinds;
const secret = (text: string) => ({ reveal: () => text });

test("(S) the key goes to no other host if the collector leads there, and nothing of it is printed", async (t) => {
  const reached: string[] = [];
  const other = await serverWith(t, (_, response) => {
    reached.push("other");
    response.end();
  });
  const collector = await serverWith(t, (incoming, response) => {
    reached.push(`${incoming.headers["api-key"]}, ${incoming.headers["content-type"]}`);
    response.writeHead(307, { location: `${other}/v1/metrics` }).end("the-key");
  });
  const printed: string[] = [];
  for (const stream of [process.stdout, process.stderr]) {
    const write = stream.write.bind(stream);
    t.mock.method(stream, "write", (...given: Parameters<typeof write>) => {
      printed.push(String(given[0]));
      return write(...given);
    });
  }
  const kind = { kind: "histogram", unit: "s", description: "A test", steps: [1], mostLabels: 1 } as const;
  const telemetry = openTelemetry({
    app: "helpdesk",
    release: "1.0.0",
    numbers: {
      target: { url: secret(`${collector}/v1/metrics`), headers: { "api-key": secret("the-key") } },
      kinds: kindsOf({ "http.server.request.duration": kind }),
      onSent: () => {},
    },
  });
  telemetry.number("http.server.request.duration", 0.2, {});
  await telemetry.close(5_000);
  assert.deepEqual(reached, ["the-key, application/x-protobuf"]);
  assert.equal(printed.join("").includes("the-key"), false);
});

test("after two sendings the numbers are those since the start, each once, and it says which one arrived", async (t) => {
  const got: Buffer[] = [];
  const arrived: boolean[] = [];
  const both = Promise.withResolvers<void>();
  const collector = await serverWith(t, async (incoming, response) => {
    got.push(Buffer.concat(await incoming.toArray()));
    response.writeHead(got.length === 1 ? 200 : 400).end();
  });
  t.mock.timers.enable({ apis: ["setInterval"] });
  const about = { unit: "1", description: "A test" };
  const telemetry = openTelemetry({
    app: "helpdesk",
    release: "1.0.0",
    numbers: {
      target: { url: secret(`${collector}/v1/metrics`), headers: {} },
      kinds: kindsOf({
        "http.server.request.duration": { ...about, kind: "histogram", steps: [1], mostLabels: 2 },
        "fw.http.refused": { ...about, kind: "counter", mostLabels: 1 },
        "fw.db.pool.waiting": { ...about, kind: "gauge", now: async () => got.length + 5 },
        "fw.log.dropped": { ...about, kind: "total", now: async () => 7 },
        "fw.job.oldest_age": { ...about, kind: "gauge", now: async () => undefined },
      }),
      onSent(isSent) {
        arrived.push(isSent);
        both.resolve();
      },
    },
  });
  const tell = () => {
    telemetry.number("http.server.request.duration", 0.5, { route: "a" });
    telemetry.number("fw.http.refused", 1, { code: "limit.exceeded" });
  };
  tell();
  t.mock.timers.tick(60_000);
  await both.promise;
  tell();
  await telemetry.close(5_000);
  const counts = got.map((body) => Object.fromEntries(numbersIn(body).map(({ name, count }) => [name, count])));
  assert.deepEqual(counts, [
    { "http.server.request.duration": 1, "fw.http.refused": 1, "fw.db.pool.waiting": 5, "fw.log.dropped": 7 },
    { "http.server.request.duration": 2, "fw.http.refused": 2, "fw.db.pool.waiting": 6, "fw.log.dropped": 7 },
  ]);
  assert.deepEqual(arrived, [true, false]);
});

test("a tool that never answers does not hold up the end of the app", async (t) => {
  const reached = Promise.withResolvers<void>();
  const silent = await serverWith(t, () => reached.resolve());
  t.mock.timers.enable({ apis: ["setInterval"] });
  const telemetry = openTelemetry({
    app: "helpdesk",
    release: "1.0.0",
    traces: { target: { url: secret(`${silent}/v1/traces`), headers: {} } },
  });
  const part = { kind: "request", name: "GET /tickets", startedAt: 0, ms: 1, values: {} } as const;
  telemetry.trace({ number: "a".repeat(32), links: [], parts: [part] });
  t.mock.timers.tick(5_000);
  await reached.promise;
  const began = performance.now();
  await telemetry.close(200);
  assert.ok(performance.now() - began < 1_500, "it waited for the sending that was on its way");
});
