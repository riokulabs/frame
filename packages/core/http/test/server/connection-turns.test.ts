// Requests that a program sends on one connection before it has the answers.
import assert from "node:assert/strict";
import { once } from "node:events";
import { connect } from "node:net";
import { type TestContext, test } from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import { open, ping } from "../support/app.ts";
import { serverOf } from "../support/both-ways.ts";

const encoder = new TextEncoder();
const inTime = { timeout: 20_000 };

/** Waits for something that comes over a connection. The clock of a test can stand still meanwhile. */
async function until(isSo: () => boolean, what: string): Promise<void> {
  const end = Date.now() + 5000;
  while (!isSo()) {
    assert.ok(Date.now() < end, `This never came: ${what}.`);
    await turn();
  }
}

/** The last part of an address says what the code does: `stream`, `hang` or `throw`. Anything else is given back. */
async function serving(t: TestContext) {
  const ran: string[] = [];
  /** Those that began and whose answer is not over: each of them has a place. */
  const inProgress = new Set<string>();
  const endStream = Promise.withResolvers<void>();
  async function* stream() {
    yield encoder.encode("begin");
    await endStream.promise;
    yield encoder.encode("end");
  }
  const edge = ping(async (_, { path }) => {
    const [what = ""] = path;
    ran.push(what);
    if (what === "hang") {
      await new Promise(() => {});
    }
    if (what === "throw") {
      throw new Error("of the plugin");
    }
    if (what === "slow") {
      await turn();
      await turn();
    }
    return { status: 200, body: what === "stream" ? stream() : `<${what}>` };
  });
  const app = await open(t, {
    edges: [edge],
    around({ number, closed }, run) {
      inProgress.add(number);
      void closed.then(() => inProgress.delete(number));
      return run();
    },
  });
  app.server.running();
  const headers = `Host: localhost:${app.port}\r\nCookie: s=ada\r\nOrigin: https://app.example\r\n`;
  const request = (what: string, body?: string) =>
    body === undefined
      ? `GET /w/acme/api/ping/${what} HTTP/1.1\r\n${headers}\r\n`
      : `POST /w/acme/api/ping/${what} HTTP/1.1\r\n${headers}Content-Length: ${body.length}\r\n\r\n${body}`;
  const caller = async (port = app.port) => {
    const socket = connect(port, "127.0.0.1");
    const seen = { text: "", isClosed: false };
    socket.setEncoding("utf8");
    socket.on("data", (part) => {
      seen.text += part;
    });
    socket.on("error", () => {});
    socket.on("close", () => {
      seen.isClosed = true;
    });
    await once(socket, "connect");
    return { socket, seen };
  };
  return { ...app, ran, inProgress, endStream, request, caller };
}

const statusesIn = (text: string) => [...text.matchAll(/HTTP\/1\.1 (\d+)/gu)].map(([, status]) => Number(status));

test(
  "(S) behind an answer that runs, two wait and none begins, and a third one cuts the connection",
  inTime,
  async (t) => {
    for (const isOnePacket of [true, false]) {
      const { ran, inProgress, endStream, request, caller } = await serving(t);
      const { socket, seen } = await caller();
      const write = async (...all: readonly string[]) => {
        for (const one of isOnePacket ? [all.join("")] : all) {
          socket.write(one);
          await new Promise((sent) => setTimeout(sent, 20));
        }
      };
      await write(request("stream"), request("throw"), request("slow"));
      await until(() => seen.text.includes("begin"), "the stream");
      assert.deepEqual([ran, inProgress.size], [["stream"], 1]);
      // Somebody else notices nothing.
      const other = await caller();
      other.socket.write(request("other"));
      await until(() => other.seen.text.includes("<other>"), "an answer on another connection");
      endStream.resolve();
      await until(() => seen.text.includes("<slow>"), "the last answer");
      assert.deepEqual(
        [ran, statusesIn(seen.text)],
        [
          ["stream", "other", "throw", "slow"],
          [200, 500, 200],
        ],
      );
      assert.equal(seen.isClosed, false);

      await write(request("hang"), request("a"), request("b"), request("c"));
      await until(() => seen.isClosed && inProgress.size === 0, "the end of the connection, and of its place");
      assert.deepEqual(ran.slice(4), ["hang"], "no code of the others");
    }
  },
);

test(
  "(S) the times of a request begin with its turn, and one with a body does not wait for ever",
  inTime,
  async (t) => {
    const { ran, inProgress, endStream, request, caller } = await serving(t);
    t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    let now = performance.now();
    t.mock.method(performance, "now", () => now);
    const pass = (ms: number) => {
      now += ms;
      t.mock.timers.tick(ms);
    };
    const long = await caller();
    long.socket.write(request("stream") + request("hang") + request("last"));
    await until(() => long.seen.text.includes("begin"), "the stream");
    pass(40_000); // Without a body, it waits for as long as it takes.
    endStream.resolve();
    await until(() => ran.includes("hang"), "its turn");
    assert.equal(inProgress.size, 1);
    pass(29_999);
    await turn();
    assert.deepEqual(statusesIn(long.seen.text), [200]);
    pass(1001); // One timer looks after all, so it is up to a second late.
    await until(() => long.seen.text.includes("<last>"), "the one behind it");
    assert.deepEqual([statusesIn(long.seen.text), long.seen.isClosed], [[200, 503, 200], false]);

    const sender = await caller();
    sender.socket.write(request("hang") + request("body", "12345"));
    await until(() => ran.length === 4, "the one that hangs");
    for (let count = 0; count < 50; count += 1) {
      await turn(); // Until the one with the body has come too.
    }
    pass(9999);
    await turn();
    assert.equal(sender.seen.isClosed, false);
    pass(1);
    await until(() => sender.seen.isClosed && inProgress.size === 0, "the end of the connection");
    assert.deepEqual(ran, ["stream", "hang", "last", "hang"]);
  },
);

test(
  "(S) those that wait never begin once the caller has left or the app stops, and the stop does not wait for them",
  inTime,
  async (t) => {
    const left = await serving(t);
    const gone = await left.caller();
    gone.socket.write(left.request("stream") + left.request("a") + left.request("b"));
    await until(() => gone.seen.text.includes("begin"), "the stream");
    gone.socket.destroy();
    await until(() => left.inProgress.size === 0, "the end of its place");
    left.endStream.resolve();

    const stopped = await serving(t);
    const { socket, seen } = await stopped.caller();
    socket.write(stopped.request("stream") + stopped.request("a") + stopped.request("b"));
    await until(() => seen.text.includes("begin"), "the stream");
    const over = stopped.server.stop();
    stopped.endStream.resolve();
    await until(() => seen.isClosed, "the end of the connection");
    assert.match(seen.text, /end\r\n0\r\n\r\n$/u, "the stream comes whole");
    stopped.server.stop("failed"); // Its door closes at once.
    await over;
    assert.deepEqual([left.ran, stopped.ran], [["stream"], ["stream"]]);
  },
);

test(
  "one after the other, 1,000 requests notice nothing, and inside another server its answers count too",
  inTime,
  async (t) => {
    const { ran, server, request, caller } = await serving(t);
    const own = Promise.withResolvers<void>();
    const guest = await serverOf(t, async (incoming, response) => {
      if (incoming.url === "/own") {
        await own.promise;
        response.end("<own>");
      } else {
        server.listener(incoming, response);
      }
    });
    for (const port of [undefined, guest]) {
      const { socket, seen } = await caller(port);
      for (let count = 0; count < 500; count += 1) {
        seen.text = "";
        socket.write(request(`${count}`));
        await until(() => seen.text.includes(`<${count}>`), `answer ${count}`);
      }
      assert.equal(seen.isClosed, false);
    }
    ran.length = 0;
    const { socket, seen } = await caller(guest);
    socket.write(`GET /own HTTP/1.1\r\nHost: localhost\r\n\r\n${request("a")}${request("b")}`);
    const other = await caller(guest);
    other.socket.write(request("other"));
    await until(() => other.seen.text.includes("<other>"), "an answer on another connection");
    assert.deepEqual(ran, ["other"]);
    own.resolve();
    await until(() => seen.text.includes("<b>"), "the last answer");
    assert.match(seen.text, /<own>.*<a>.*<b>/su);
  },
);
