import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { type TestContext, test } from "node:test";
import { openTelemetry } from "@unpublished/frame-telemetry";
import { numbersIn, partsIn } from "../../../../tests/shared/numbers-sent.ts";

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
    traces: { onSent: () => {} },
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
    traces: { onSent: () => {} },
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

const tracesTo = (collector: string, onSent: (isSent: boolean, lost: number) => void) =>
  openTelemetry({
    app: "helpdesk",
    release: "1.0.0",
    numbers: { kinds: kindsOf({}), onSent: () => {} },
    traces: { target: { url: secret(`${collector}/v1/traces`), headers: {} }, onSent },
  });
const traceOf = (matters: boolean, letter = "a") => {
  const part = { kind: "request", name: "GET /tickets", startedAt: 0, ms: 1, values: {} } as const;
  return { number: letter.repeat(32), links: [], parts: [part], matters };
};

test("a tool that never answers does not hold up the end of the app, and what it did not get is counted", async (t) => {
  const reached = Promise.withResolvers<() => void>();
  const silent = await serverWith(t, (_, response) => reached.resolve(() => response.end()));
  t.mock.timers.enable({ apis: ["setInterval"] });
  const reports: [boolean, number][] = [];
  const telemetry = tracesTo(silent, (...one) => reports.push(one));
  telemetry.trace(traceOf(true));
  t.mock.timers.tick(5_000);
  const answer = await reached.promise;
  const began = performance.now();
  await telemetry.close(200);
  assert.ok(performance.now() - began < 1_500, "it waited for the sending that was on its way");
  assert.deepEqual(reports, [[false, 1]]);
  answer(); // Otherwise the exporter would try again, and keep this file from ending.
});

test("while the tool does not answer, 10,000 parts wait at most, and the usual ones leave room for those that matter", async (t) => {
  const [reached, answers] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const got: string[] = [];
  const collector = await serverWith(t, async (incoming, response) => {
    got.push(...partsIn(Buffer.concat(await incoming.toArray())).map(({ trace }) => trace.slice(0, 1)));
    reached.resolve();
    await answers.promise;
    response.end();
  });
  t.mock.timers.enable({ apis: ["setInterval"] });
  let lost = 0;
  const telemetry = tracesTo(collector, (_, more) => {
    lost += more;
  });
  telemetry.trace(traceOf(true, "a"));
  t.mock.timers.tick(5_000);
  await reached.promise;
  for (const [matters, letter] of [
    [false, "b"],
    [true, "c"],
  ] as const) {
    for (let count = 0; count < 12_000; count += 1) {
      telemetry.trace(traceOf(matters, letter));
    }
  }
  t.mock.timers.tick(5_000); // Nothing goes out as long as the first one is on its way.
  answers.resolve();
  await telemetry.close(20_000);
  const count = (letter: string) => got.filter((one) => one === letter).length;
  assert.deepEqual([count("a"), count("b"), count("c"), lost], [1, 5_000, 4_999, 14_001]);
});

test("in a steady rush, each round of 5 seconds says once how many were lost, and only one that lost none says so", async (t) => {
  const collector = await serverWith(t, (incoming, response) => {
    incoming.resume().on("end", () => response.end());
  });
  t.mock.timers.enable({ apis: ["setInterval"] });
  const rounds: [boolean, number][] = [];
  let ended = Promise.withResolvers<void>();
  const telemetry = tracesTo(collector, (...round) => {
    rounds.push(round);
    ended.resolve();
  });
  for (const count of [7_000, 7_000, 3_000]) {
    ended = Promise.withResolvers();
    for (let place = 0; place < count; place += 1) {
      telemetry.trace(traceOf(false));
    }
    t.mock.timers.tick(5_000);
    telemetry.trace(traceOf(true)); // It comes while the round runs, and waits for the next one.
    await ended.promise;
    await new Promise((resolve) => setTimeout(resolve, 1)); // The round is over then.
  }
  await telemetry.close(5_000);
  assert.deepEqual(rounds, [
    [true, 2_000],
    [true, 2_000],
    [true, 0],
    [true, 0],
  ]);
});

test("if the app ends while a round is on its way, each trace arrives once, and nothing is sent after that", async (t) => {
  const [reached, answers] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const got: number[] = [];
  const collector = await serverWith(t, async (incoming, response) => {
    got.push(partsIn(Buffer.concat(await incoming.toArray())).length);
    reached.resolve();
    await answers.promise;
    response.end();
  });
  t.mock.timers.enable({ apis: ["setInterval"] });
  const telemetry = tracesTo(collector, () => {});
  for (let count = 0; count < 3_000; count += 1) {
    telemetry.trace(traceOf(true));
  }
  t.mock.timers.tick(5_000);
  await reached.promise;
  const closed = telemetry.close(1_000);
  answers.resolve();
  await closed;
  assert.deepEqual(got, [1_000, 1_000, 1_000]);
});
