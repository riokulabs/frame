// An answer of which the other side takes nothing is cut, and one that is slow or has nothing to say is not.
import assert from "node:assert/strict";
import { connect } from "node:net";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { open, ping } from "../support/app.ts";

const large = Buffer.alloc(32 * 1024 * 1024, "a"); // More than the buffers of the system take by themselves.
const limits = { taking: 600 };
const origin = "http://localhost";

async function* stream(first: Uint8Array, thenMs: number) {
  yield first;
  await pause(thenMs);
  yield Buffer.from("end");
}
const edge = ping(async (_, { path }) => ({
  status: 200,
  body: path[0] === "large" ? large : path[0] === "full" ? stream(large, 0) : stream(Buffer.from("begin"), 1500),
}));

test("(S) over a connection, whoever takes nothing loses the answer, and whoever takes a little keeps it", async (t) => {
  const { port, server } = await open(t, { edges: [edge], limits });
  server.running();
  const caller = (path: string) => {
    const socket = connect(port, "127.0.0.1", () => {
      socket.write(
        `GET /w/acme/api/ping/${path} HTTP/1.1\r\nHost: localhost:${port}\r\nCookie: s=ada\r\nConnection: close\r\n\r\n`,
      );
    });
    const seen = { bytes: 0, text: "" };
    const closed = new Promise<void>((resolve) => socket.on("error", () => {}).on("close", () => resolve()));
    return { socket, seen, closed };
  };
  for (const path of ["large", "full"]) {
    const { socket, seen, closed } = caller(path);
    socket.pause();
    await pause(1500);
    socket.on("data", (part) => {
      seen.bytes += part.length;
    });
    socket.resume();
    await closed;
    assert.ok(seen.bytes < large.length, `${path}: it got ${seen.bytes}`);
  }
  // Each time it reads a little and then waits, in all for longer than the limit.
  for (const path of ["large", "full"]) {
    const { socket, seen, closed } = caller(path);
    let rests = 0;
    socket.on("data", (part) => {
      seen.bytes += part.length;
      if (seen.bytes > (rests + 1) * 4 * 1024 * 1024 && rests < 6) {
        rests += 1;
        socket.pause();
        setTimeout(() => socket.resume(), 200);
      }
    });
    await closed;
    assert.ok(seen.bytes > large.length, `${path}, slowly: it got ${seen.bytes}`);
    assert.equal(rests, 6);
  }
  const quiet = caller("quiet");
  quiet.socket.on("data", (part) => {
    quiet.seen.text += part;
  });
  await quiet.closed;
  assert.match(quiet.seen.text, /begin.*end/su, "it had nothing to send for more than twice the time");
});

test("(S) a program that hands in a request and takes no piece of the answer loses it too", async (t) => {
  const { server } = await open(t, { edges: [edge], limits }, { publicUrl: origin });
  server.running();
  const ask = (path: string) =>
    server.fetch(new Request(`${origin}/w/acme/api/ping/${path}`, { headers: { cookie: "s=ada" } }), {
      address: "127.0.0.1",
    });
  assert.match(await (await ask("quiet")).text(), /^beginend$/u);
  const left = await ask("quiet");
  await pause(1000);
  await assert.rejects(left.text(), /broken off/u);
});

test("(S) of callers who left before their answer, nothing goes on", async (t) => {
  const running = new Set<unknown>();
  let started = 0;
  const { setInterval: begin, clearInterval: end } = globalThis;
  t.mock.method(globalThis, "setInterval", (...given: Parameters<typeof begin>) => {
    const timer = begin(...given);
    running.add(timer);
    started += 1;
    return timer;
  });
  t.mock.method(globalThis, "clearInterval", (timer: NodeJS.Timeout) => {
    running.delete(timer);
    end(timer);
  });
  const goOn = Promise.withResolvers<void>();
  const late = "late".repeat(5000); // Large enough that its reader is watched.
  const begun = Array.from({ length: 5 }, () => Promise.withResolvers<void>());
  const closed: Promise<void>[] = [];
  let calls = 0;
  const slow = ping(async () => {
    begun[calls]?.resolve();
    calls += 1;
    await goOn.promise;
    return { status: 200, body: late };
  });
  const { port, server, ask } = await open(t, {
    edges: [slow],
    around(request, run) {
      closed.push(request.closed);
      return run();
    },
  });
  server.running();
  for (const one of begun) {
    const socket = connect(port, "127.0.0.1", () => {
      socket.write(`GET /w/acme/api/ping HTTP/1.1\r\nHost: localhost:${port}\r\nCookie: s=ada\r\n\r\n`);
    });
    await one.promise;
    socket.destroy();
  }
  await Promise.all(closed);
  goOn.resolve();
  // Whoever asks after that gets an answer, and by then the five others have theirs, which nobody reads.
  assert.equal((await ask("GET /w/acme/api/ping", ["Cookie: s=ada"])).body, late);
  await Promise.all(closed);
  assert.equal(running.size, 0);
  assert.ok(started > 0);
});
