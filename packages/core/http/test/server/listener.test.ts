// An app inside a server that a program has already: which requests it takes, and what it leaves alone.
import assert from "node:assert/strict";
import type { IncomingMessage, ServerResponse } from "node:http";
import { text } from "node:stream/consumers";
import { test } from "node:test";
import type { FindRoute } from "@unpublished/http";
import { ping, running } from "../support/app.ts";
import { overConnection, serverOf } from "../support/both-ways.ts";
import { send } from "../support/connection.ts";

const headers = { cookie: "s=ada", "content-type": "application/json", "sec-fetch-site": "same-origin" };
const edge = ping(async (_, { json }) => ({ status: 200, body: JSON.stringify(await json()) }));

test("an address that the app does not have goes on with its body unread, and the others are taken whole", async (t) => {
  // At this address, the app has a route for another method.
  const findRoute: FindRoute<string> = (_, [first]) => (first === "about" ? { allowed: ["GET"] } : undefined);
  const { server } = await running(t, { edges: [edge], findRoute });
  // As Express does it for an app that is mounted at /w.
  const port = await serverOf(t, (incoming: IncomingMessage & { originalUrl?: string }, response) => {
    incoming.originalUrl = incoming.url ?? "";
    incoming.url = incoming.originalUrl.replace("/w/", "/");
    server.listener(incoming, response, async () => response.end(`page: ${await text(incoming)}`));
  });
  const ask = async (path: string) => {
    const { status, body } = await overConnection(port, { method: "POST", path, headers, body: "{}" });
    return [status, body.startsWith("page") ? body : (JSON.parse(body).code ?? body)];
  };
  assert.deepEqual(await ask("/w/acme/api/ping?a=%zz"), [400, "request.invalid"]);
  assert.deepEqual(await ask("/w/acme/api/ping"), [200, "{}"]);
  assert.deepEqual(await ask("/w/acme/about"), [405, "request.wrong_method"]);
  for (const path of ["/", "/w/acme/api/pinger", "/.auth/sign-in", "/.try/x", "/a//b"]) {
    assert.deepEqual(await ask(path), [200, "page: {}"], path);
  }
  await server.stop();
  assert.deepEqual(await ask("/w/acme/api/ping"), [503, "system.busy"]);
  assert.deepEqual(await ask("/"), [200, "page: {}"]);
});

test("a body that the program has read before gets an answer at once: an empty one as such, another one as its mistake", async (t) => {
  const { server, reports } = await running(t, { edges: [edge] });
  const readFirst = async (incoming: IncomingMessage, response: ServerResponse) => {
    await text(incoming);
    server.listener(incoming, response);
  };
  const port = await serverOf(t, readFirst);
  const ask = async (body: string) => {
    const more = { ...headers, "content-length": `${body.length}` };
    const answer = await overConnection(port, { method: "POST", path: "/w/acme/api/ping", headers: more, body });
    return [answer.status, JSON.parse(answer.body).code];
  };
  assert.deepEqual(await ask(""), [400, "request.invalid"]);
  assert.deepEqual(await ask("{}"), [500, "system.unexpected"]);
  const codes = reports.flatMap((entry) => ("error" in entry ? [(entry.error as { code?: string }).code] : []));
  assert.deepEqual(codes, ["request.body_used"]);
});

test("a caller who waits before it sends its body hears once that it may", async (t) => {
  const { server } = await running(t, { edges: [edge] });
  const port = await serverOf(t, server.listener);
  const lines = Object.entries({ host: "localhost", connection: "close", expect: "100-continue", ...headers });
  const head = lines.map(([name, value]) => `${name}: ${value}`);
  const heard = await send(
    port,
    ["POST /w/acme/api/ping HTTP/1.1", ...head, "content-length: 2", "", "{}"].join("\r\n"),
  );
  assert.deepEqual(heard.match(/^HTTP.*$/gmu), ["HTTP/1.1 100 Continue", "HTTP/1.1 200 OK"]);
});
