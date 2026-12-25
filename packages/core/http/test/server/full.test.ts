// A server that has no place for one more request, or for one more stream.
import assert from "node:assert/strict";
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
