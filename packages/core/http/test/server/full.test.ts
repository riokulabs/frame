// A server that has no place for one more request, or for one more stream.
import assert from "node:assert/strict";
import { once } from "node:events";
import { connect } from "node:net";
import { test } from "node:test";
import { open, ping } from "../support/app.ts";

const full = { isShort: false, takesTooMuch: true, limit: "core.requestsAtOnce" };
const ada = "Cookie: s=ada";

test("(S) without a place, no code runs and no body is read, and `/.ready` answers as always", async (t) => {
  let ran = 0;
  const edge = ping(async (_, request) => {
    ran += 1;
    return { status: 200, body: await request.bytes() };
  });
  const { ask, server } = await open(t, { edges: [edge], mayBegin: () => false, whyRefused: () => full });
  server.running();
  // It promises a body and never sends it. Whoever waited for that would not answer.
  const { status, headers, body } = await ask("POST /w/acme/api/ping", [
    ada,
    "Origin: https://app.example",
    "Content-Length: 900",
  ]);
  const { code, limit, retry } = JSON.parse(body);
  assert.deepEqual([status, code, limit, retry, ran], [429, "limit.exceeded", "core.requestsAtOnce", true, 0]);
  assert.match(headers["retry-after"] ?? "", /^[1-5]$/u);
  assert.equal((await ask("GET /.ready")).status, 200);
  assert.equal((await ask("GET /nowhere")).status, 404, "what the checks refuse needs no place");
});

test("an answer in pieces needs a place of its own, and without one not a single piece is sent", async (t) => {
  let hasPlace = true;
  let asked = 0;
  async function* pieces() {
    yield new TextEncoder().encode("piece");
  }
  const edge = ping(async (_, { path }) => ({ status: 200, body: path[0] === "stream" ? pieces() : "whole" }));
  const { ask, server } = await open(t, {
    edges: [edge],
    whyRefused: () => (hasPlace ? undefined : { ...full, takesTooMuch: false }),
    mayStream() {
      asked += 1;
      return hasPlace;
    },
  });
  server.running();
  const get = (path: string) => ask(`GET /w/acme/api/ping/${path}`, [ada]);
  assert.match((await get("stream")).body, /piece/u);
  hasPlace = false;
  const refused = await get("stream");
  assert.deepEqual([refused.status, JSON.parse(refused.body).code], [503, "system.busy"]);
  assert.equal(refused.body.includes("piece"), false);
  assert.deepEqual([(await get("whole")).body, asked], ["whole", 2]);
});

test("(S) whoever leaves while it is looked up who they are gets no code of an edge", async (t) => {
  let ran = 0;
  const edge = ping(async () => {
    ran += 1;
    return { status: 200, body: "ran" };
  });
  let [asked, known] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  let closed = Promise.resolve();
  const origin = "http://localhost";
  const { port, server, ask } = await open(
    t,
    {
      edges: [edge],
      async whoAsks() {
        asked.resolve();
        await known.promise;
        return { kind: "user", user: "ada" };
      },
      around(request, run) {
        closed = request.closed;
        return run();
      },
    },
    { publicUrl: origin },
  );
  server.running();
  const socket = connect(port, "127.0.0.1");
  await once(socket, "connect");
  socket.write(`GET /w/acme/api/ping HTTP/1.1\r\nHost: localhost:${port}\r\nCookie: s=ada\r\n\r\n`);
  await asked.promise;
  socket.destroy();
  await closed;
  known.resolve();
  // Whoever asks after that and stays gets an answer. By then, the code for the one who left would have begun too.
  const url = `${origin}/w/acme/api/ping`;
  assert.deepEqual([(await ask("GET /w/acme/api/ping", [ada])).body, ran], ["ran", 1], "over a connection");
  [asked, known] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const leaving = new AbortController();
  const request = new Request(url, { headers: { cookie: "s=ada" }, signal: leaving.signal });
  const answer = server.fetch(request, { address: "127.0.0.1" });
  await asked.promise;
  leaving.abort();
  known.resolve();
  assert.equal((await answer).status, 503, "a program that ends its own request still gets an answer");
  const stays = await server.fetch(new Request(url, { headers: { cookie: "s=ada" } }), { address: "127.0.0.1" });
  assert.deepEqual([await stays.text(), ran], ["ran", 2], "through fetch");
});
