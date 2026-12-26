// The events of an app for its window, over a real connection (RFC 54 rules 8 and 15, RFC 30 rules 20 and 21).
import assert from "node:assert/strict";
import { once } from "node:events";
import { connect, createServer, type Socket } from "node:net";
import { text } from "node:stream/consumers";
import { type TestContext, test } from "node:test";
import { type LogOptions, makeLog, makeWindowLog } from "../../src/observe/observe.ts";

const names = { action: new Set<string>(), job: new Set<string>(), plugin: new Set<string>() };
const link = "http://localhost:3000/.try/8Jx0";

/** The end of the app and that of the window. */
async function ends(t: TestContext): Promise<[Socket, Socket]> {
  const server = createServer({ pauseOnConnect: true }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(typeof address === "object" && address !== null);
  const [app, [window]] = [connect(address.port, address.address), await once(server, "connection")];
  t.after(() => {
    app.destroy();
    window.destroy();
    server.close();
  });
  return [app, window];
}

test("RFC 54 rule 8: while the window takes nothing the app goes on, 8 megabytes wait, and it hears later how many are missing", async (t) => {
  const [app, window] = await ends(t);
  const log = makeWindowLog({ release: "1", names, output: app });
  const count = 14_000;
  for (let index = 0; index < count; index += 1) {
    log.tell("window.link", { link: "x".repeat(1_000) });
  }
  const { dropped } = log.state();
  assert.ok(app.writableLength <= 8_000_000 && app.writableLength > 7_900_000, `${app.writableLength}`);
  assert.ok(dropped > 0);
  const written = text(window); // Now it reads.
  while (log.state().dropped > 0) {
    await once(app, "drain");
  }
  await log.end();
  app.end();
  const events = (await written)
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));
  const missing = events.filter(({ event }) => event === "log.missing");
  assert.deepEqual([missing.map(({ values }) => values.dropped), events.length], [[dropped], count - dropped + 1]);
});

/** What a log writes, with the time of the test. */
function written(run: (options: LogOptions & { output: NonNullable<LogOptions["output"]> }) => void) {
  let all = "";
  const write = (line: string) => {
    all += line;
  };
  run({ release: "1", names, now: () => 0, output: { writableLength: 0, write, on: () => {} } });
  return all
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));
}
const every = { time: "1970-01-01T00:00:00.000Z", level: "info", release: "1" };

test("RFC 54 rule 15: the window hears the link and that the app runs, and no value that has another type", () => {
  const events = written((options) => {
    const log = makeWindowLog(options);
    log.tell("window.link", { link });
    log.tell("app.running", { address: "http://localhost:3000", milliseconds: 1449 });
    log.tell("window.link", { link: 7 as unknown as string });
  });
  assert.deepEqual(events, [
    { ...every, event: "window.link", values: { link } },
    { ...every, event: "app.running", values: { address: "http://localhost:3000", milliseconds: 1449 } },
    { ...every, event: "window.link", leftOut: 1 },
  ]);
});

test("RFC 54 rule 37: the try of a job has its name and two numbers, and no result but those that are stated", () => {
  const [request, run] = ["a".repeat(32), "b".repeat(32)];
  const events = written((options) => {
    const log = makeWindowLog({ ...options, names: { ...names, job: new Set(["invoice.receipt"]) } });
    const about = { job: "invoice.receipt", request, run };
    log.tell("job.ended", { result: "again", milliseconds: 12 }, about);
    log.tell("job.ended", { result: "Ana" as "done", milliseconds: 12 }, { ...about, job: "ana.typed" });
  });
  const ended = { ...every, event: "job.ended", request, run };
  assert.deepEqual(events, [
    { ...ended, job: "invoice.receipt", values: { result: "again", milliseconds: 12 } },
    { ...ended, values: { milliseconds: 12 }, leftOut: 1 },
  ]);
});

test("(S) RFC 54 rule 41: the log of production takes no link: it does not compile, and forced it shows nothing", () => {
  const events = written((options) => {
    const log = makeLog(options);
    // @ts-expect-error: this is no entry of a log.
    log.add("window.link", { values: { link } });
    assert.equal("tell" in log, false);
  });
  assert.deepEqual(events, [{ ...every, level: "warn", event: "log.unknown_event", leftOut: 1 }]);
});
