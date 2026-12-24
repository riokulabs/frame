import assert from "node:assert/strict";
import type { Socket } from "node:net";
import { type TestContext, test } from "node:test";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { failed, guard } from "./support/guard.ts";
import { saying, sayingAll, serve } from "./support/server.ts";

const most = 5_000_000;

async function answered(t: TestContext, answer: (socket: Socket) => void, request = {}, seconds = 5) {
  const server = await serve(t, answer);
  try {
    return await guard().call(`http://shop.example.com:${server.port}`, request, { seconds });
  } finally {
    await server.allClosed(); // Whatever the end was, no connection stays open.
  }
}

test("RFC 48 rule 27: the code gets status, headers and body", async (t) => {
  const head = "\nX-Two: 1\nX-Two: 2\nSet-Cookie: a=1\nSet-Cookie: b=2";
  const answer = await answered(t, sayingAll('{"name":"Zoë"}', "500 Oh No", head));
  assert.equal(answer.status, 500);
  assert.deepEqual(answer.headers, { "content-length": "15", "x-two": "1, 2", "set-cookie": ["a=1", "b=2"] });
  assert.deepEqual(answer.bytes, new Uint8Array(Buffer.from('{"name":"Zoë"}')));
  assert.equal(answer.text(), '{"name":"Zoë"}');
  assert.deepEqual(answer.json(), { name: "Zoë" });
  // (S) Not a view of memory in which the bytes of others lie.
  assert.equal(answer.bytes.buffer.byteLength, 15);
});

test("RFC 48 rule 31: (S) what is no JSON is unreadable, and the error does not show it", async (t) => {
  const answer = await answered(t, sayingAll("hunter2"));
  assert.throws(() => answer.json(), failed("unreadable"));
  assert.equal(answer.text(), "hunter2");
});

test("RFC 48 rule 28: an answer without a body is whole without one", async (t) => {
  const length = "\ncontent-length: 9";
  assert.equal(
    (await answered(t, saying(`200 OK${length}\ncontent-encoding: gzip`), { method: "HEAD" })).bytes.length,
    0,
  );
  assert.equal((await answered(t, saying("204 No Content"))).bytes.length, 0);
  assert.equal((await answered(t, saying(`304 Not Modified${length}`))).bytes.length, 0);
});

test("RFC 48 rule 29: 5,000,000 bytes are an answer, and one more is not", async (t) => {
  for (const pack of [(bytes: Buffer) => sayingAll(bytes), zipped]) {
    assert.equal((await answered(t, pack(Buffer.alloc(most)))).bytes.length, most);
    await assert.rejects(answered(t, pack(Buffer.alloc(most + 1))), failed("too_large"));
  }
  // (S) 50 MB in 50 kB, and one without an end.
  await assert.rejects(answered(t, zipped(Buffer.alloc(50_000_000))), failed("too_large"));
  let sent = 0;
  const endless = (socket: Socket) => {
    saying("200 OK")(socket);
    const more = () => {
      sent += 100_000;
      return socket.writable && socket.write(Buffer.alloc(100_000), more);
    };
    more();
  };
  await assert.rejects(answered(t, endless), failed("too_large"));
  assert.ok(sent < 50_000_000, `${sent} bytes were taken`);
});

const zipped = (bytes: Buffer) => sayingAll(gzipSync(bytes), "200 OK", "\ncontent-encoding: gzip");

test("RFC 48 rule 29: gzip is unpacked, and another packing is unreadable", async (t) => {
  assert.equal((await answered(t, zipped(Buffer.from("fine")))).text(), "fine");
  const inCapitals = sayingAll(gzipSync("fine"), "200 OK", "\ncontent-encoding: GZIP");
  assert.equal((await answered(t, inCapitals)).text(), "fine");
  const wrong = {
    br: sayingAll(brotliCompressSync("fine"), "200 OK", "\ncontent-encoding: br"),
    twice: sayingAll(gzipSync("fine"), "200 OK", "\ncontent-encoding: gzip, gzip"),
    "not packed": sayingAll("fine", "200 OK", "\ncontent-encoding: gzip"),
    "cut off": sayingAll(gzipSync("fine").subarray(0, 12), "200 OK", "\ncontent-encoding: gzip"),
  };
  for (const [name, answer] of Object.entries(wrong)) {
    await assert.rejects(answered(t, answer), failed("unreadable"), name);
  }
});

const ends = (answer: (socket: Socket) => void) => (socket: Socket) => {
  answer(socket);
  socket.end();
};
const chunked = "200 OK\ntransfer-encoding: chunked";
const breaking: Record<string, (socket: Socket) => void> = {
  "nothing at all": (socket) => socket.end(),
  "half a head": (socket) => socket.end("HTTP/1.1 200 OK\r\nx-a"),
  "a body before its length": ends(saying("200 OK\ncontent-length: 9", "short")),
  "a packed body before its length": ends(
    saying("200 OK\ncontent-length: 99\ncontent-encoding: gzip", gzipSync("fine")),
  ),
  "a chunk without the last one": ends(saying(chunked, "4\r\nfine\r\n")),
  "no HTTP": (socket) => socket.end("hello\r\n\r\n"),
  "a wrong chunk": saying(chunked, "zz\r\n"),
  "a head without an end": (socket) => socket.write(`HTTP/1.1 200 OK\r\nx-a: ${"a".repeat(100_000)}`),
  "another protocol": saying("101 Switching Protocols\nupgrade: other\nconnection: upgrade", "hello"),
  "a hard end": (socket) => socket.resetAndDestroy(),
};
for (const [name, answer] of Object.entries(breaking)) {
  test(`RFC 48 rule 30: ${name} is broken off, and never a short answer`, async (t) => {
    await assert.rejects(answered(t, answer), failed("broken_off"));
  });
}

test("RFC 48 rule 30: nobody at the port, and a name that nobody knows", async (t) => {
  const server = await serve(t, () => {});
  const { call } = guard();
  await assert.rejects(call("http://127.0.0.1:1"), failed("unreachable"));
  await assert.rejects(guard({ addresses: [] }).call(`http://shop.example.com:${server.port}`), failed("unreachable"));
  await assert.rejects(
    guard({ addresses: [[]] }).call(`http://shop.example.com:${server.port}`),
    failed("unreachable"),
  );
  assert.equal(server.count, 0);
});

const drop = (socket: Socket) => {
  saying("200 OK\ncontent-length: 1000")(socket);
  const timer = setInterval(() => socket.write("a"), 20);
  socket.once("close", () => clearInterval(timer));
};
const slow: Record<string, (socket: Socket) => void> = {
  "that never answers": () => {},
  "with a byte now and then": drop,
};
for (const [name, answer] of Object.entries(slow)) {
  test(`RFC 48 rule 28: a server ${name} is too slow`, async (t) => {
    const begin = performance.now();
    await assert.rejects(answered(t, answer, {}, 0.15), failed("too_slow"));
    assert.ok(performance.now() - begin < 1000);
  });
}

test("RFC 48 rule 28: the time counts from the look-up of the name", async () => {
  const { makeSend } = await import("../src/send.ts");
  const send = makeSend({ isAllowed: () => true, report: () => {}, lookup: (() => {}) as never });
  const server = {
    name: "shop",
    owner: "app",
    seconds: 0.05,
    value: { address: "https://a.example.com", from: "operator" },
  };
  await assert.rejects(send(server as never, { path: "/" }, new AbortController().signal), failed("too_slow"));
});

test("RFC 48 rule 33: a signal breaks a call off, and before the call nothing begins", async (t) => {
  const stop = new AbortController();
  const server = await serve(t, () => stop.abort());
  const { call, asked } = guard();
  const at = `http://shop.example.com:${server.port}`;
  await assert.rejects(call(at, {}, {}, stop.signal), failed("broken_off"));
  await server.allClosed();
  assert.deepEqual([asked.length, server.count], [1, 1]);
  await assert.rejects(call(at, {}, {}, stop.signal), failed("broken_off"));
  assert.deepEqual([asked.length, server.count], [1, 1]);
});

test("RFC 48 rule 32: a call that fails is not repeated, and two at once share nothing", async (t) => {
  const server = await serve(t, (socket) => socket.end());
  const { call } = guard();
  const at = `http://shop.example.com:${server.port}`;
  await Promise.all([1, 2].map(() => assert.rejects(call(at), failed("broken_off"))));
  assert.equal(server.count, 2);
});
