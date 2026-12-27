import assert from "node:assert/strict";
import { once } from "node:events";
import { Agent, get, type IncomingMessage } from "node:http";
import { connect } from "node:net";
import { type TestContext, test } from "node:test";
import { setTimeout as after } from "node:timers/promises";
import type { ActionAnswer } from "@unpublished/contracts";
import type { Edge } from "../../src/server/server.ts";
import { context, open, ping, running } from "../support/app.ts";

/** Only ends a test that hangs. A busy computer needs seconds for some of them. */
const inTime = { timeout: 30_000 };
const never = new Promise<never>(() => {});
const long = 60_000;
const limits = { closeDoor: 0, breakOff: long, afterError: long };
const ada = ["Cookie: s=ada"];
const question = "GET /w/acme/api/ping";
const saved: ActionAnswer = { ok: true, hidden: false, repeated: false, output: {} };
const answers: Readonly<Record<string, ActionAnswer>> = {
  save: saved,
  fail: { ok: false, code: "access.denied", message: "No." },
  lose: { ok: false, code: "system.outcome_unknown", message: "Nobody knows." },
};
const busy = { status: 503, code: "system.busy", retry: true };
const unknown = { status: 503, code: "system.outcome_unknown", retry: false };

/** `save` succeeds, `fail` does not, `lose` may have saved, and `wait` never ends. */
const contextOf = () => ({
  ...context,
  find: () => never,
  failureOf: () => undefined,
  run: async (action: string): Promise<ActionAnswer> =>
    action === "wait" ? never : (answers[action] ?? assert.fail(action)),
});

/** Does these actions, the last one without waiting for it, and never answers. */
const stuckAfter = (actions: readonly string[], key?: string): Edge =>
  ping(async (ctx) => {
    for (const action of actions) {
      const run = ctx.run(action, {}, key);
      await (action === "wait" ? undefined : run);
    }
    return never;
  });

const shown = ({ body }: { readonly body: string }) => {
  const { status, code, retry } = JSON.parse(body);
  return { status, code, retry };
};
/** Long enough for a request over this computer to reach its edge. */
const reached = () => after(50);

async function withEdge(t: TestContext, edge: Edge, more: object = {}, core: object = {}) {
  return running(t, { edges: [edge], contextOf, limits: { ...limits, ...more } }, core);
}

test("RFC 36 rule 37: 20 connections go on asking while it stops, and none fails", inTime, async (t) => {
  const slow = ping(async () => {
    await after(5);
    return { status: 200, body: "here" };
  });
  const { port, server, ask, reports } = await withEdge(t, slow, { closeDoor: long });
  let isStopping = false;
  const last: object[] = [];
  const client = async () => {
    for (;;) {
      const askedLate = isStopping;
      const answer = await fetch(`http://127.0.0.1:${port}/w/acme/api/ping`, { headers: { Cookie: "s=ada" } });
      assert.equal(`${answer.status} ${await answer.text()}`, "200 here");
      if (askedLate) {
        return last.push([answer.headers.get("connection")]);
      }
    }
  };
  const clients = Array.from({ length: 20 }, client);
  await reached();
  const stopped = server.stop();
  isStopping = true;
  assert.deepEqual(await ask("GET /.ready").then(({ status, body }) => [status, body]), [503, "not ready"]);
  await Promise.all(clients);
  assert.deepEqual(
    last,
    Array.from({ length: 20 }, () => ["close"]),
  );
  // Only now, however long the computer took: a door that closes earlier cuts a connection that is about to ask.
  server.stop("failed");
  await stopped;
  await assert.rejects(fetch(`http://127.0.0.1:${port}/.ready`));
  assert.ok(reports.every(({ event }) => event === "request.answered"));
});

const cases: Readonly<Record<string, [edge: Edge, answer: object, actions: object]>> = {
  "an action that succeeded": [stuckAfter(["save"]), unknown, { save: 1 }],
  "an action that still runs": [stuckAfter(["fail", "wait"]), unknown, { wait: 1 }],
  "the same action twice, each with a key": [
    stuckAfter(["save", "save"], "k"),
    { ...unknown, retry: true },
    { save: 1 },
  ],
  "an action that may have saved": [stuckAfter(["lose"]), unknown, { lose: 1 }],
  "an action that failed": [stuckAfter(["fail"]), busy, {}],
  "no action": [stuckAfter([]), busy, {}],
};
for (const [name, [edge, expected, actions]] of Object.entries(cases)) {
  test(`RFC 36 rules 31, 38 and 41: what takes too long is broken off, with ${name}`, inTime, async (t) => {
    const stopping = await withEdge(t, edge, { breakOff: 100 });
    const asked = stopping.ask(question, ada);
    await reached();
    await stopping.server.stop();
    assert.deepEqual(shown(await asked), expected);
    assert.deepEqual(stopping.reports, [{ event: "server.broken_off", requests: 1, actions }]);

    const alone = await withEdge(t, edge, { answer: 50 });
    assert.deepEqual(shown(await alone.ask(question, ada)), expected);
    assert.deepEqual(alone.reports, [{ event: "server.broken_off", requests: 1, actions }]);
    assert.equal((await alone.ask("GET /.ready")).status, 200);
  });
}

/** What came until the end, and whether that was the end of the answer. */
async function received(port: number) {
  const [answer] = await once(get({ port, path: "/w/acme/api/ping", headers: { Cookie: "s=ada" } }), "response");
  let body = "";
  try {
    for await (const part of answer) {
      body += part;
    }
  } catch {}
  return { body, isWhole: answer.complete };
}

test("RFC 36 rules 31 and 38: an answer that has begun may take longer, but a stop cuts it", inTime, async (t) => {
  const endless = ping(async () => ({
    status: 200,
    body: (async function* () {
      yield Buffer.from("a");
      await never;
    })(),
  }));
  const slow = ping(async () => ({
    status: 200,
    body: (async function* () {
      yield Buffer.from("a");
      await after(150);
      yield Buffer.from("b");
    })(),
  }));
  const alone = await withEdge(t, slow, { answer: 50 });
  assert.deepEqual(await received(alone.port), { body: "ab", isWhole: true });
  const { port, server, reports } = await withEdge(t, endless, { breakOff: 100 });
  const cut = received(port);
  await reached();
  await server.stop();
  assert.deepEqual(await cut, { body: "a", isWhole: false });
  assert.deepEqual(reports, [{ event: "server.broken_off", requests: 1, actions: {} }]);
});

test("RFC 36 rule 38: the signal is aborted, and whatever the edge does then changes nothing", inTime, async (t) => {
  const late: unknown[] = [];
  const edge = ping(async (ctx, { signal }) => {
    await once(signal, "abort");
    late.push(await ctx.run("save", {}).catch((error: Error) => error.message));
    return { status: 200, body: "too late" };
  });
  const { ask, server, reports } = await withEdge(t, edge, { breakOff: 60 });
  const asked = ask(question, ada);
  await reached();
  await server.stop();
  assert.deepEqual(shown(await asked), busy);
  assert.deepEqual(late, ["This request has its answer already. Nothing runs for it any more."]);
  assert.deepEqual(reports, [{ event: "server.broken_off", requests: 1, actions: {} }]);
});

test("RFC 36 rule 38: a page of another address can read that answer", inTime, async (t) => {
  const { ask } = await withEdge(t, stuckAfter([]), { answer: 50 });
  const { headers } = await ask(question, ["Authorization: Bearer ada", "Origin: https://page.example"]);
  assert.equal(headers["access-control-allow-origin"], "https://page.example");
});

test("RFC 36 rule 40: a second stop breaks off everything at once, and a third changes nothing", inTime, async (t) => {
  const { ask, server, port, reports } = await withEdge(t, stuckAfter(["save"]), { closeDoor: long });
  const asked = [ask(question, ada), ask(question, ada)];
  await reached();
  const first = server.stop();
  await Promise.all([server.stop("now"), server.stop("now"), server.stop("failed"), first]);
  assert.deepEqual((await Promise.all(asked)).map(shown), [unknown, unknown]);
  assert.deepEqual(reports, [{ event: "server.broken_off", requests: 2, actions: { save: 2 } }]);
  await assert.rejects(fetch(`http://127.0.0.1:${port}/.ready`));
});

const atOnce: Readonly<Record<string, [how: "asked" | "failed", isRunning: boolean, inDevelopment: boolean]>> = {
  "RFC 36 rule 39: after an error that nobody caught": ["failed", true, false],
  "RFC 36 rule 37: in development": ["asked", true, true],
  "RFC 36 rule 37: an app that was not running yet": ["asked", false, false],
};
for (const [name, [how, isRunning, inDevelopment]] of Object.entries(atOnce)) {
  test(`${name}, no new connection is taken from the first moment`, inTime, async (t) => {
    const { server, port } = await open(t, { inDevelopment, limits: { ...limits, closeDoor: long } });
    if (isRunning) {
      server.running();
    }
    const stopped = server.stop(how);
    await assert.rejects(fetch(`http://127.0.0.1:${port}/.ready`));
    await stopped;
  });
}

test("RFC 36 rule 39: after an error, what runs has a shorter time", inTime, async (t) => {
  const { ask, server } = await withEdge(t, stuckAfter([]), { afterError: 100 });
  const asked = ask(question, ada);
  await reached();
  server.stop();
  await server.stop("failed");
  assert.deepEqual(shown(await asked), busy);
});

test(
  "RFC 36 rule 37: connections without a whole request are closed, and one with a request is not",
  inTime,
  async (t) => {
    const gate = Promise.withResolvers<void>();
    const edge = ping(async () => {
      await gate.promise;
      return { status: 200, body: "finished" };
    });
    const { ask, server, port } = await withEdge(t, edge);
    const asked = ask(question, ada);
    const others = ["", "GET /.ready HTTP/1.1\r\nHost: a", "GET /.ready HTTP/1.1\r\nHost: a\r\n\r\n"].map((text) => {
      const socket = connect(port, "127.0.0.1", () => socket.write(text));
      socket.resume();
      return once(socket, "close");
    });
    await reached();
    const stopped = server.stop();
    await Promise.all(others);
    gate.resolve();
    assert.equal((await asked).body, "finished");
    await stopped;
  },
);

test(
  "RFC 36 rule 37: the stop waits for what runs, also if nobody waits for its answer any more",
  inTime,
  async (t) => {
    const log: string[] = [];
    const edge = ping(async () => {
      await after(150);
      log.push("saved");
      return { status: 200 };
    });
    const { server, port } = await withEdge(t, edge);
    const socket = connect(port, "127.0.0.1", () =>
      socket.write(`${question} HTTP/1.1\r\nHost: localhost\r\n${ada.join()}\r\n\r\n`),
    );
    await reached();
    socket.destroy();
    await server.stop();
    assert.deepEqual(log, ["saved"]);
  },
);

test("RFC 36 rule 37: an answer that began before the stop closes its connection too", inTime, async (t) => {
  const slow = ping(async () => {
    await after(100);
    return { status: 200, body: "here" };
  });
  const { server, port } = await withEdge(t, slow);
  const asked = fetch(`http://127.0.0.1:${port}/w/acme/api/ping`, { headers: { Cookie: "s=ada" } });
  await reached();
  const stopped = server.stop();
  assert.equal((await asked).headers.get("connection"), "close");
  await stopped;
});

test("without a stop, a connection is used again after an answer in pieces", inTime, async (t) => {
  const pieces = ping(async () => ({ status: 200, body: new Response("in pieces").body ?? assert.fail() }));
  const { port } = await withEdge(t, pieces);
  const agent = new Agent({ keepAlive: true, maxSockets: 1 });
  t.after(() => agent.destroy());
  const from = async () => {
    const asking = get({ agent, port, host: "127.0.0.1", path: "/w/acme/api/ping", headers: { Cookie: "s=ada" } });
    const [answer]: IncomingMessage[] = await once(asking, "response");
    const { localPort } = answer?.socket ?? assert.fail();
    await once(answer?.resume() ?? assert.fail(), "end");
    return localPort;
  };
  assert.equal(await from(), await from());
});

test("a connection closes with its answer also if a part of that was sent before the stop", inTime, async (t) => {
  let end = () => {};
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(Buffer.from("first"));
      end = () => {
        controller.enqueue(Buffer.from(" and last"));
        controller.close();
      };
    },
  });
  const closed = Promise.withResolvers<void>();
  const { server, port } = await running(t, {
    edges: [ping(async () => ({ status: 200, body }))],
    contextOf,
    limits: { ...limits, lastBytes: 5000 },
    onClosed: closed.resolve,
  });
  const agent = new Agent({ keepAlive: true }); // It would leave the connection open.
  t.after(() => agent.destroy());
  const asking = get({ agent, port, host: "127.0.0.1", path: "/w/acme/api/ping", headers: { Cookie: "s=ada" } });
  const [answer]: IncomingMessage[] = await once(asking, "response");
  assert.ok(answer);
  const parts = answer.setEncoding("utf8")[Symbol.asyncIterator]();
  assert.equal((await parts.next()).value, "first");
  const began = performance.now();
  const stopped = server.stop();
  await closed.promise;
  end();
  assert.deepEqual([(await parts.next()).value, (await parts.next()).done], [" and last", true]);
  await stopped;
  assert.ok(performance.now() - began < 2000);
});

test("RFC 36 rule 38: a request that is broken off during its checks never reaches the edge", inTime, async (t) => {
  const gate = Promise.withResolvers<void>();
  const edge = ping(async () => assert.fail("The edge was called."));
  const whoAsks = async () => {
    await gate.promise;
    return { kind: "user", user: "ada" } as const;
  };
  const { ask, server, asked, reports } = await running(t, {
    edges: [edge],
    whoAsks,
    limits: { ...limits, breakOff: 100 },
  });
  const answer = ask(question, ada);
  await reached();
  await server.stop();
  gate.resolve();
  assert.deepEqual(shown(await answer), busy);
  await reached();
  assert.deepEqual([asked, reports], [[], [{ event: "server.broken_off", requests: 1, actions: {} }]]);
});
