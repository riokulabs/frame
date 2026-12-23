// The body of a request, sent over a bare connection to a real server (RFC 36 rules 10 and 11).
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, IncomingMessage, type ServerResponse } from "node:http";
import { type AddressInfo, connect, Socket } from "node:net";
import { type TestContext, test } from "node:test";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { type Body, bodyOf } from "../../src/request/body.ts";

const limits = { bytes: 1000, milliseconds: 5000 };
type Edge = (body: Body, request: IncomingMessage) => Promise<unknown>;
interface Sent {
  readonly socket: Socket;
  /** What the edge gave, or the code and the message of the error. */
  readonly outcome: Promise<unknown>;
}

/** Sends `head` and `body` as they are. `edge` runs in the server, for this one request. */
async function send(t: TestContext, head: string[], body: string | Buffer, edge: Edge, more = {}): Promise<Sent> {
  const { promise, resolve } = Promise.withResolvers<unknown>();
  const answer = (request: IncomingMessage, response: ServerResponse, goOn?: () => void) => {
    edge(bodyOf(request, { ...limits, ...more }, goOn), request)
      .catch(({ code, message }) => ({ code, message }))
      .then((outcome) => {
        resolve(outcome);
        response.end("done");
      });
  };
  const server = createServer(answer);
  server.on("checkContinue", (request, response) => answer(request, response, () => response.writeContinue()));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const socket = connect((server.address() as AddressInfo).port, "127.0.0.1");
  socket.on("error", () => {});
  t.after(() => {
    socket.destroy();
    server.closeAllConnections();
    server.close();
  });
  socket.write(`POST / HTTP/1.1\r\nHost: a\r\n${head.map((line) => `${line}\r\n`).join("")}\r\n`);
  socket.write(body);
  return { socket, outcome: promise };
}
const typed = "Content-Type: application/json";
const lengthOf = (body: string | Buffer) => `Content-Length: ${Buffer.byteLength(body)}`;
const chunk = (text: string) => `${Buffer.byteLength(text).toString(16)}\r\n${text}\r\n`;
const lastChunk = "0\r\n\r\n";
const json: Edge = (body) => body.json();
const size: Edge = async (body) => (await body.bytes()).length;
const asJson = async (t: TestContext, body: string | Buffer, head = [typed], more = {}) =>
  (await send(t, [...head, lengthOf(body)], body, json, more)).outcome;
const tooLarge = { code: "request.too_large", message: "The body has more than 1000 bytes." };
const wrongType = {
  code: "request.invalid",
  message: 'Header content-type: expected "application/json", in UTF-8.',
};
const invalid = (message: string) => ({ code: "request.invalid", message });

test("RFC 36 rule 10: a body of exactly the limit is taken, and one byte more is not", async (t) => {
  const [fits, larger] = ["x".repeat(1000), "x".repeat(1001)];
  assert.equal(await (await send(t, [lengthOf(fits)], fits, size)).outcome, 1000);
  const chunked = "Transfer-Encoding: chunked";
  assert.equal(await (await send(t, [chunked], chunk(fits) + lastChunk, size)).outcome, 1000);
  // Neither of the two ends, so whoever waited for the end would be too slow.
  assert.deepEqual(await (await send(t, [lengthOf(larger)], "", size)).outcome, tooLarge);
  assert.deepEqual(await (await send(t, [chunked], chunk(larger), size)).outcome, tooLarge);
});

test("RFC 36 rule 10: what an edge gets holds the body and no memory beside it", async (t) => {
  // None, a few bytes, and more than the first piece of memory, so that it has grown.
  for (const text of ["", "ab", "x".repeat(70_000)]) {
    const edge: Edge = async (body) => Buffer.from((await body.bytes()).buffer).toString();
    const { outcome } = await send(t, [lengthOf(text)], text, edge, { bytes: 1_048_576 });
    assert.equal(await outcome, text);
  }
});

test("RFC 36 rule 10: after a refusal nothing more is read", async (t) => {
  let request: IncomingMessage | undefined;
  const edge: Edge = async (body, one) => {
    request = one;
    await body.bytes().catch(() => {});
    const before = one.socket.bytesRead;
    await new Promise((go) => setTimeout(go, 100));
    return one.socket.bytesRead - before;
  };
  const { outcome } = await send(t, ["Transfer-Encoding: chunked"], chunk("x".repeat(5_000_000)), edge);
  assert.ok(((await outcome) as number) < 200_000, `${await outcome} bytes were read`);
  assert.equal(request?.isPaused(), true);
});

test("RFC 36 rule 10: a body that stops halfway is too slow, and one that comes in time is not", async (t) => {
  const { outcome } = await send(t, [typed, "Content-Length: 10"], '{"a"', json, { milliseconds: 50 });
  assert.deepEqual(await outcome, { code: "request.too_slow", message: "The body did not come in time." });
  const slow = await send(t, [typed, "Content-Length: 7"], '{"a"', json);
  setTimeout(() => slow.socket.write(":1}"), 20);
  assert.deepEqual(await slow.outcome, { a: 1 });
});

test("RFC 36 rule 10: the clock stops when the body is there", async (t) => {
  const edge: Edge = async (body, request) => {
    await body.bytes();
    const { mock } = t.mock.method(request, "pause");
    await new Promise((go) => setTimeout(go, 100));
    return mock.callCount();
  };
  const { outcome } = await send(t, ["Content-Length: 1"], "x", edge, { milliseconds: 50 });
  assert.equal(await outcome, 0);
});

test("RFC 36 rule 10: the other side is told to go on only when somebody asks for the body, and can send it", async (t) => {
  const ask = async (head: string[], edge: Edge) => {
    let heard = "";
    const { socket, outcome } = await send(t, [...head, "Expect: 100-continue"], "", edge);
    socket.on("data", (data) => {
      heard += data;
      if (heard === "HTTP/1.1 100 Continue\r\n\r\n") {
        socket.write('{"a":1}');
      }
    });
    const result = await outcome;
    await once(socket, "data");
    return { result, toldTo: heard.startsWith("HTTP/1.1 100 ") };
  };
  const seven = "Content-Length: 7";
  assert.deepEqual(await ask([typed, seven], json), { result: { a: 1 }, toldTo: true });
  assert.deepEqual(await ask([typed, seven], async () => "not asked"), { result: "not asked", toldTo: false });
  assert.deepEqual(await ask(["Content-Length: 1001"], size), { result: tooLarge, toldTo: false });
  assert.deepEqual(await ask(["Content-Type: text/plain", seven], json), { result: wrongType, toldTo: false });
});

test("RFC 36 rule 10: whoever is gone is not waited for", async (t) => {
  const gone = invalid("The body ended before all of it was there.");
  const halfway = await send(t, ["Content-Length: 10"], "x", size);
  setTimeout(() => halfway.socket.destroy(), 20);
  assert.deepEqual(await halfway.outcome, gone);
  const before = await send(t, ["Content-Length: 10"], "x", async (body, request) => {
    before.socket.destroy();
    await new Promise((go) => request.once("close", go));
    return body.bytes();
  });
  assert.deepEqual(await before.outcome, gone);
});

test("RFC 36 rule 11: JSON is taken by its type, in UTF-8 and not compressed", async (t) => {
  const taken = [
    "application/json",
    "Application/JSON",
    "application/vnd.api+json",
    "application/json; charset=utf-8",
    'application/json ;charset="UTF-8"',
  ];
  for (const type of taken) {
    assert.deepEqual(await asJson(t, '{"a":1}', [`Content-Type: ${type}`]), { a: 1 }, type);
  }
  const refused = [
    "text/plain",
    "application /json",
    "application/json\ta",
    "application/json text/plain",
    "application/json, text/plain",
    "text/plain, application/json",
    "text/plain; x=application/json",
    "application/jsonp",
    "application/+json",
    "application/json; charset=latin1",
    "application/json; charset=utf-8; charset=latin1",
  ];
  for (const type of refused) {
    assert.deepEqual(await asJson(t, '{"a":1}', [`Content-Type: ${type}`]), wrongType, type);
  }
  assert.deepEqual(await asJson(t, '{"a":1}', []), wrongType);
  const packed = invalid("Header content-encoding: send the body as it is, not compressed.");
  for (const encoding of ["gzip", "identity"]) {
    assert.deepEqual(await asJson(t, "{}", [typed, `Content-Encoding: ${encoding}`]), packed);
  }
});

test("RFC 36 rule 11: what is no JSON is refused with its place, and without a word of the text", async (t) => {
  const nested = (levels: number) => "[".repeat(levels) + "]".repeat(levels);
  assert.ok(Array.isArray(await asJson(t, nested(20))));
  const depth = "More than 20 lists and objects are inside each other.";
  const cases: [string | Buffer, string][] = [
    [nested(21), `Body, line 1, column 21: ${depth}`],
    ['{\n  "a": secret\n}', "Body, line 2, column 8: This is not JSON."],
    ['{"a":1} secret', "Body, line 1, column 9: This is not JSON."],
    ["", "Body, line 1, column 1: This is not JSON."],
    [Buffer.from([0x22, 0x61, 0xff, 0x22]), "Body, line 1, column 3: This is not UTF-8."],
    ['{"secret":1,\n"secret":2}', "Body, line 2, column 1: This name stands twice in its object."],
    ['{"a":1,"\\u0061":2}', "Body, line 1, column 8: This name stands twice in its object."],
  ];
  for (const [body, message] of cases) {
    assert.deepEqual(await asJson(t, body), invalid(message), message);
  }
});

test("RFC 36 rule 11: a character that arrives in pieces is whole", async (t) => {
  const text = '{"é":"😀é"}';
  const { socket, outcome } = await send(t, [typed, lengthOf(text)], "", json);
  socket.setNoDelay(true);
  for (const byte of Buffer.from(text)) {
    socket.write(Buffer.of(byte));
    await new Promise((go) => setTimeout(go, 1));
  }
  assert.deepEqual(await outcome, { é: "😀é" });
});

test("RFC 36 rule 11: `__proto__` is a name like any other", async (t) => {
  const value = (await asJson(t, '{"__proto__":{"admin":true}}')) as object;
  assert.deepEqual(Object.keys(value), ["__proto__"]);
  assert.equal(Object.getPrototypeOf(value), Object.prototype);
});

test("RFC 36 rule 10: asked twice, the answer is the same, also when it is a refusal", async (t) => {
  const twice: Edge = async (body) => [await body.json(), await body.json(), (await body.bytes()).length];
  const head = [typed, "Content-Length: 7"];
  assert.deepEqual(await (await send(t, head, '{"a":1}', twice)).outcome, [{ a: 1 }, { a: 1 }, 7]);
  const refusedTwice: Edge = async (body) => {
    const [first, second] = await Promise.allSettled([body.json(), body.json()]);
    return first.status === "rejected" && second.status === "rejected" && first.reason === second.reason;
  };
  assert.equal(await (await send(t, head, "{secret", refusedTwice)).outcome, true);
});

test("RFC 36 rule 30: an edge that asks and does not wait cannot end the process with a refusal", async (t) => {
  const forgets: Edge = async (body) => {
    body.json();
    body.bytes();
    await new Promise((go) => setTimeout(go, 20));
    return "goes on";
  };
  assert.equal(await (await send(t, ["Content-Length: 2000"], "", forgets)).outcome, "goes on");
});

test("RFC 36 rule 10: a body in tiny pieces keeps none of the large ones that they were cut from", async () => {
  const request = new IncomingMessage(new Socket());
  const body = bodyOf(request, limits).bytes();
  const large = Array.from({ length: 1000 }, () => {
    const piece = Buffer.allocUnsafeSlow(10_000).fill("x", 0, 1).subarray(0, 1);
    request.push(piece);
    return new WeakRef(piece.buffer);
  });
  await new Promise((go) => setImmediate(go));
  // Not left to Node.js, which cleans up when it likes. The size of the memory would still change after this.
  setFlagsFromString("--expose-gc");
  runInNewContext("gc")();
  const kept = large.filter((one) => one.deref() !== undefined).length;
  request.push(null);
  assert.equal(Buffer.from(await body).toString(), "x".repeat(1000));
  assert.ok(kept < 10, `${kept} of 1000 were kept`); // The stream may still hold the last ones.
});
