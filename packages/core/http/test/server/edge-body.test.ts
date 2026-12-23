// The body of a request, and the connection after one that was not read (RFC 36 rules 10, 11 and 28).
import assert from "node:assert/strict";
import { once } from "node:events";
import { connect, Server, type Socket } from "node:net";
import { type TestContext, test } from "node:test";
import { failure, ping, running } from "../support/app.ts";

const inTime = { timeout: 10_000 };
const head = "POST /w/acme/api/ping HTTP/1.1\r\nHost: a\r\nCookie: s=ada\r\nSec-Fetch-Site: none\r\n";
const json = "Content-Type: application/json\r\n";

/** A connection that a test keeps open. `heard` is all that came so far. */
async function connected(t: TestContext, port: number) {
  const socket = connect({ port, host: "127.0.0.1", allowHalfOpen: true });
  const state = { heard: "", error: "" };
  socket.setEncoding("utf8").on("data", (text) => {
    state.heard += text;
  });
  socket.on("error", (error) => {
    state.error = error.message;
  });
  t.after(() => socket.destroy());
  await once(socket, "connect");
  return { socket, state };
}
const early = ping(async () => ({ status: 200, body: "early" }));

test("RFC 36 rule 10: after an answer to a body without an end, the connection is closed", inTime, async (t) => {
  const { port } = await running(t, { edges: [early], limits: { closing: 50 } });
  for (const length of ["Content-Length: 20", "Transfer-Encoding: chunked"]) {
    const { socket, state } = await connected(t, port);
    socket.write(`${head}${length}\r\n\r\n5\r\n`);
    await once(socket, "end");
    assert.match(state.heard, /^HTTP\/1\.1 200 OK\r\n[\s\S]*connection: close\r\n[\s\S]*\r\n\r\nearly$/i);
    await once(socket.end(), "close");
    assert.equal(state.error, "");
  }
});

test("RFC 36 rule 10: 20 MB that nobody reads do not hide the answer, and are not read", inTime, async (t) => {
  const received: Socket[] = [];
  const { mock } = t.mock.method(Server.prototype, "listen");
  const { port } = await running(t, { edges: [early], limits: { closing: 100 } });
  const server = mock.calls.at(-1)?.this;
  assert.ok(server instanceof Server);
  server.on("connection", (one: Socket) => received.push(one));
  const { socket, state } = await connected(t, port);
  socket.write(`${head}Content-Length: 20000000\r\n\r\n`);
  socket.write(Buffer.alloc(20_000_000));
  await once(socket, "end");
  assert.match(state.heard, /\r\n\r\nearly$/);
  // The server waits no longer for the other side, which is still sending.
  await new Promise((closed) => socket.once("close", closed));
  assert.notEqual(state.error, "");
  const [read = Number.NaN] = received.map(({ bytesRead }) => bytesRead);
  assert.ok(read < 2_000_000, `${read} bytes`);
});

test(
  "RFC 36 rule 10: a body that was read whole leaves the connection open for the next request",
  inTime,
  async (t) => {
    const edge = ping(async (_, request) => ({ status: 200, body: `<${JSON.stringify(await request.json())}>` }));
    const { port } = await running(t, { edges: [edge] });
    const { socket, state } = await connected(t, port);
    for (const body of ['["é"]', "{}"]) {
      state.heard = "";
      socket.write(`${head}${json}Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
      while (!state.heard.includes(`<${body}>`)) {
        await once(socket, "data");
      }
      assert.match(state.heard, /connection: keep-alive/i);
    }
  },
);

test("RFC 36 rule 10: the other side is told to go on only when the edge asks for the body", inTime, async (t) => {
  const edge = ping(async (_, request) => {
    const isAsked = request.query.length > 0;
    return { status: 200, body: isAsked ? String((await request.bytes()).length) : "not asked" };
  });
  const { port } = await running(t, { edges: [edge], limits: { closing: 50 } });
  const waits = `${head}Content-Length: 3\r\nExpect: 100-continue\r\n\r\n`;

  const first = await connected(t, port);
  first.socket.write(waits);
  await once(first.socket, "end");
  assert.match(first.state.heard, /^HTTP\/1\.1 200 OK\r\n[\s\S]*not asked$/);

  const second = await connected(t, port);
  second.socket.write(waits.replace("ping ", "ping?read ").replace("\r\n\r\n", "\r\nConnection: close\r\n\r\n"));
  await once(second.socket, "data");
  assert.equal(second.state.heard, "HTTP/1.1 100 Continue\r\n\r\n");
  second.socket.write("abc");
  await once(second.socket, "end");
  assert.match(second.state.heard, /Continue\r\n\r\nHTTP\/1\.1 200 OK\r\n[\s\S]*\r\n\r\n3$/);
});

test("RFC 36: an edge need not catch what is wrong with a body", inTime, async (t) => {
  const seen: unknown[] = [];
  const edge = ping(async (ctx, request) => {
    if (request.query.length === 0) {
      return { status: 200, body: JSON.stringify(await request.json()) };
    }
    const error = await request.json().catch((thrown: unknown) => thrown);
    seen.push(ctx.failureOf(error), ctx.failureOf(new Error("another")));
    return { status: 200 };
  });
  const limits = { body: 50, closing: 50 };
  const { ask, reports } = await running(t, { edges: [edge], limits });
  const post = "POST /w/acme/api/ping";
  const all = ["Cookie: s=ada", "Sec-Fetch-Site: none"];
  const cases = [
    [["Content-Length: 1001", "Content-Type: application/json"], 413, "request.too_large"],
    [["Content-Length: 10", "Content-Type: application/json"], 408, "request.too_slow"],
    [["Content-Length: 0", "Content-Type: application/json"], 400, "request.invalid"],
    [["Content-Length: 10", "Content-Type: text/plain"], 400, "request.invalid"],
  ] as const;
  for (const [headers, status, code] of cases) {
    const heard = failure(await ask(post, [...all, ...headers]));
    assert.deepEqual([heard.status, heard.body.code], [status, code]);
  }
  assert.deepEqual(new Set(reports.map(({ event }) => event)), new Set(["request.answered"])); // No fault of ours.
  await ask(`${post}?caught`, [...all, "Content-Type: text/plain"]);
  const message = 'Header content-type: expected "application/json", in UTF-8.';
  assert.deepEqual(seen, [{ code: "request.invalid", message }, undefined]);
});

test("RFC 36 rule 28: an edge hears when the other side is gone, and that is no fault of it", inTime, async (t) => {
  const { promise: isAborted, resolve: aborted } = Promise.withResolvers<void>();
  const { promise: isEnded, resolve: ended } = Promise.withResolvers<void>();
  async function* endless() {
    try {
      for (;;) {
        yield Buffer.from("a");
        await new Promise(setImmediate);
      }
    } finally {
      ended();
    }
  }
  const edge = ping(async (_, { signal, query }) => {
    if (query.length > 0) {
      return { status: 200, body: endless() };
    }
    asks();
    await new Promise((_resolve, reject) => {
      (signal as globalThis.AbortSignal).addEventListener("abort", () => {
        aborted();
        reject((signal as globalThis.AbortSignal).reason);
      });
    });
    return { status: 200 };
  });
  const { promise: isAsked, resolve: asks } = Promise.withResolvers<void>();
  const { port, reports, ask } = await running(t, { edges: [edge] });

  const first = await connected(t, port);
  first.socket.write(`${head}\r\n`);
  await isAsked;
  first.socket.destroy();
  await isAborted;

  const second = await connected(t, port);
  second.socket.write(`${head.replace("ping ", "ping?pieces ")}\r\n`);
  await once(second.socket, "data");
  second.socket.destroy();
  await isEnded;
  await ask("GET /.ready");
  assert.deepEqual(
    reports.filter(({ event }) => event === "system.unexpected"),
    [],
  );
});

test("RFC 36 rule 28: nobody waits for a first piece when the other side is gone", inTime, async (t) => {
  const { promise: isAsked, resolve: asks } = Promise.withResolvers<void>();
  const { promise: isGivenUp, resolve: givesUp } = Promise.withResolvers<void>();
  const pieces: AsyncIterator<Uint8Array> = {
    next() {
      asks();
      return new Promise(() => {});
    },
    async return() {
      givesUp();
      return { done: true, value: undefined };
    },
  };
  const edge = ping(async () => ({ status: 200, body: { [Symbol.asyncIterator]: () => pieces } }));
  const { port, reports, ask } = await running(t, { edges: [edge] });
  const { socket } = await connected(t, port);
  socket.write(`${head}\r\n`);
  await isAsked;
  socket.destroy();
  await isGivenUp;
  await ask("GET /.ready");
  assert.ok(reports.every(({ event }) => event !== "system.unexpected"));
});
