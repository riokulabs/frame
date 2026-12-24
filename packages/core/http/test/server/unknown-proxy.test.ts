// What a server says and hands on of a proxy in front of it (RFC 47 rules 8 and 9).
import assert from "node:assert/strict";
import { test } from "node:test";
import { ping, running } from "../support/app.ts";

const person = "198.51.100.7";
const forwarded = `X-Forwarded-For: ${person}`;

test("(S) RFC 47 rule 9: a proxy that nobody named is reported once, and without its address", async (t) => {
  const { ask, reports } = await running(t, {}, { proxies: ["10.0.0.5"] });
  await ask("GET /.ready");
  assert.deepEqual(reports, []);
  await ask("GET /.ready", [forwarded]);
  await ask("GET /.ready", [forwarded]);
  assert.deepEqual(reports, [{ event: "server.unknown_proxy" }]);
});

test("RFC 47 rule 9: one that is named is not reported", async (t) => {
  const { ask, reports } = await running(t, {}, { proxies: ["127.0.0.0/8"] });
  assert.equal((await ask("GET /.ready", [forwarded])).status, 200);
  assert.deepEqual(reports, []);
});

test("(S) RFC 47 rule 8: no edge learns from which address a request comes", async (t) => {
  const edge = ping(async (context, request) => {
    const { headers } = request;
    return { status: 200, body: JSON.stringify([headers, Object.keys(context), request]) };
  });
  const { ask, asked } = await running(t, { edges: [edge] }, { workspaces: "one", proxies: ["127.0.0.1"] });
  const others = [`Forwarded: for=${person}`, `X-Real-IP: ${person}`, "X-Other: 1"];
  const headers = ["Authorization: Bearer ada", forwarded, ...others];
  const { status, body } = await ask("GET /api/ping", headers);
  assert.equal(status, 200);
  assert.equal(JSON.parse(body)[0]["x-other"], "1");
  for (const text of [body, JSON.stringify(asked)]) {
    assert.doesNotMatch(text, /198\.51\.100\.7|127\.0\.0\.1|forwarded|real-ip/i);
  }
});

test("(S) a header of 1,000 addresses, and one with a comma alone, change no answer", async (t) => {
  const { ask } = await running(t, {}, { workspaces: "one", proxies: ["127.0.0.1"] });
  const plain = await ask("GET /api/ping", ["Authorization: Bearer ada"]);
  assert.equal(plain.status, 200);
  const many = Array.from({ length: 1_000 }, (_, index) => `10.0.${index >> 8}.${index % 256}`).join(",");
  for (const value of [many, ",", ""]) {
    assert.deepEqual(await ask("GET /api/ping", ["Authorization: Bearer ada", `X-Forwarded-For: ${value}`]), plain);
  }
});
