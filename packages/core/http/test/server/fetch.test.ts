// A Request that a program hands in, and a request to a server of its own, get the answer that our server gives.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { EdgeAnswer, EdgeRequest } from "@unpublished/contracts";
import type { FindRoute } from "@unpublished/http";
import { ping, running } from "../support/app.ts";
import {
  type Asked,
  answerOf,
  handedIn,
  overConnection,
  requestFor,
  serverOf,
  withoutNumber,
} from "../support/both-ways.ts";

const home = { address: "127.0.0.1" };
const cookie = "s=ada";
const at = "/w/acme/api/ping";
const json = { cookie, "content-type": "application/json", "sec-fetch-site": "same-origin" };
const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

async function* pieces(...texts: string[]) {
  for (const text of texts) {
    yield Buffer.from(text);
  }
}
const answers: Readonly<Record<string, (request: EdgeRequest) => EdgeAnswer | Promise<EdgeAnswer>>> = {
  query: ({ query }) => ({ status: 200, body: JSON.stringify(query) }),
  pieces: () => ({ status: 200, headers: { "content-type": "text/plain" }, body: pieces("one,", "two,", "three") }),
  cookies: () => ({ status: 200, headers: { "set-cookie": ["a=1; Path=/", "b=2; Path=/"] }, body: "two" }),
  bytes: () => ({ status: 200, body: new Uint8Array([104, 105]) }),
  empty: () => ({ status: 204 }),
  reset: () => ({ status: 205 }),
  body: async ({ json: read }) => ({ status: 201, body: JSON.stringify(await read()) }),
  throws: () => Promise.reject(new Error("The password is hunter2")),
  header: () => ({ status: 200, headers: { "x-a": "a\nb" } }),
  late: () => ({
    status: 200,
    body: (async function* () {
      yield await Promise.reject(new Error("The password is hunter2"));
    })(),
  }),
};
const edge = ping((_, request) => {
  const [what = "query"] = request.path;
  return Promise.resolve(answers[what]?.(request) ?? { status: 200, body: "other" });
});

const findRoute: FindRoute<string> = (_, [first]) =>
  first === "hello"
    ? {
        name: "GET /hello",
        isOpen: true,
        begin: () => ({
          memberOf: async () => undefined,
          answer: async ({ hasBody }) => ({ status: 200, headers: {}, body: `has a body: ${await hasBody()}` }),
          failed: () => {},
          end: () => {},
        }),
      }
    : undefined;

interface Row extends Asked {
  readonly status: number;
  /** All of the body, or the code of a failure. */
  readonly gives: string;
}
const rows: Readonly<Record<string, Row>> = {
  "an address that nobody has": { path: "/nowhere", status: 404, gives: "request.unknown_address" },
  "nobody signed in": { path: at, status: 401, gives: "auth.required" },
  "another company": { path: "/w/other/api/ping", headers: { cookie }, status: 404, gives: "workspace.not_found" },
  "a page of another address": {
    ...{
      method: "POST",
      path: at,
      headers: { ...json, "sec-fetch-site": "cross-site", origin: "https://evil.example" },
      body: "{}",
    },
    ...{ status: 403, gives: "auth.cross_site" },
  },
  "a body that is too long": {
    ...{ method: "POST", path: `${at}/body`, headers: json, body: JSON.stringify("x".repeat(1_000)) },
    ...{ status: 413, gives: "request.too_large" },
  },
  "a body in pieces that is too long": {
    ...{ method: "POST", path: `${at}/body`, headers: json, body: ['"', "x".repeat(600), "x".repeat(600), '"'] },
    ...{ status: 413, gives: "request.too_large" },
  },
  "a body": {
    ...{ method: "POST", path: `${at}/body`, headers: json, body: '{"a":"é"}' },
    ...{ status: 201, gives: '{"a":"é"}' },
  },
  "broken JSON": {
    ...{ method: "POST", path: `${at}/body`, headers: json, body: '{"a":' },
    ...{ status: 400, gives: "request.invalid" },
  },
  "no body where one is needed": {
    ...{ method: "POST", path: `${at}/body`, headers: json, status: 400, gives: "request.invalid" },
  },
  "an answer in pieces": { path: `${at}/pieces`, headers: { cookie }, status: 200, gives: "one,two,three" },
  "an answer in bytes": { path: `${at}/bytes`, headers: { cookie }, status: 200, gives: "hi" },
  "an answer with two cookies": { path: `${at}/cookies`, headers: { cookie }, status: 200, gives: "two" },
  "an answer without a body": { path: `${at}/empty`, headers: { cookie }, status: 204, gives: "" },
  "an answer that empties a form": { path: `${at}/reset`, headers: { cookie }, status: 205, gives: "" },
  "code that throws": { path: `${at}/throws`, headers: { cookie }, status: 500, gives: "system.unexpected" },
  "a header with a wrong form": { path: `${at}/header`, headers: { cookie }, status: 500, gives: "system.unexpected" },
  "pieces that fail before the first": {
    path: `${at}/late`,
    headers: { cookie },
    status: 500,
    gives: "system.unexpected",
  },
  HEAD: { method: "HEAD", path: `${at}/bytes`, headers: { cookie }, status: 200, gives: "" },
  "HEAD of an answer in pieces": { method: "HEAD", path: `${at}/pieces`, headers: { cookie }, status: 200, gives: "" },
  "OPTIONS of a page that may ask": {
    method: "OPTIONS",
    path: at,
    headers: { origin: "https://page.example", "access-control-request-method": "POST" },
    ...{ status: 204, gives: "" },
  },
  "two slashes ahead": { path: "//x", status: 400, gives: "request.invalid" },
  "a slash at the end": { path: "/x/", status: 400, gives: "request.invalid" },
  "a slash inside a part": { path: "/x%2Fy", status: 400, gives: "request.invalid" },
  "a broken percent sign": { path: "/x%zz", status: 400, gives: "request.invalid" },
  "the same name twice behind the ?": {
    ...{ path: `${at}?a=1&a=2&b=%20`, headers: { cookie }, status: 200, gives: '[["a","1"],["a","2"],["b"," "]]' },
  },
  "a route of the app": { path: "/hello", status: 200, gives: "has a body: false" },
  "a body for a route": { method: "POST", path: "/hello", body: "{}", status: 200, gives: "has a body: true" },
  "no body for a route": { method: "POST", path: "/hello", status: 200, gives: "has a body: false" },
  "whether it is ready": { path: "/.ready", status: 200, gives: "ready" },
};
for (const [name, { status, gives, ...asked }] of Object.entries(rows)) {
  test(`fetch, the listener and the server give the same answer: ${name}`, async (t) => {
    const { server, port } = await running(t, { edges: [edge], findRoute });
    const [connection, response] = [await overConnection(port, asked), await handedIn(server, port, asked)];
    assert.deepEqual(withoutNumber(response), withoutNumber(connection));
    const other = await serverOf(t, server.listener);
    assert.deepEqual(withoutNumber(await overConnection(other, asked)), withoutNumber(connection));
    const isFailure = response.headers["content-type"]?.[0] === "application/problem+json";
    assert.deepEqual([response.status, isFailure ? JSON.parse(response.body).code : response.body], [status, gives]);
    assert.doesNotMatch(response.body, /hunter2/u);
  });
}

test("our server answers without a Request and without a Response", async (t) => {
  const { port } = await running(t, { edges: [edge] });
  const { Request: request, Response: response } = globalThis;
  t.after(() => Object.assign(globalThis, { Request: request, Response: response }));
  const refuse = class {
    constructor() {
      throw new Error("The server built one.");
    }
  };
  Object.assign(globalThis, { Request: refuse, Response: refuse });
  const answer = await overConnection(port, { path: `${at}/pieces`, headers: { cookie } });
  assert.deepEqual([answer.status, answer.body], [200, "one,two,three"]);
});

/** An edge whose work goes on until its signal ends it. */
function waiting() {
  const seen: string[] = [];
  const work = ping(async (_, { signal }) => {
    seen.push("begun");
    await new Promise((resolve) => signal.addEventListener("abort", resolve));
    seen.push("ended");
    throw signal.reason;
  });
  return { seen, work };
}

test("a caller that ends its request ends the work behind it, and that is no error of the app", async (t) => {
  const { seen, work } = waiting();
  const { server, port, reports } = await running(t, { edges: [work] });
  const caller = new AbortController();
  const request = new Request(requestFor(port, { path: at, headers: { cookie } }), { signal: caller.signal });
  const answer = server.fetch(request, home);
  while (seen.length === 0) {
    await nextTurn();
  }
  caller.abort();
  assert.equal((await answer).status, 500);
  assert.deepEqual(seen, ["begun", "ended"]);
  assert.deepEqual(
    reports.filter(({ event }) => event === "system.unexpected"),
    [],
  );
});

test("nothing is begun for a request that its caller had ended before", async (t) => {
  const { seen, work } = waiting();
  const { server, port } = await running(t, { edges: [work] });
  const request = new Request(requestFor(port, { path: at, headers: { cookie } }), { signal: AbortSignal.abort() });
  assert.equal((await server.fetch(request, home)).status, 503);
  assert.deepEqual(seen, []);
});

/** Pieces without an end. `state` says whether their code was told to stop. */
function endless() {
  const state = { given: 0, isOver: false };
  async function* all() {
    try {
      while (true) {
        state.given += 1;
        yield Buffer.from("piece");
        await nextTurn();
      }
    } finally {
      state.isOver = true;
    }
  }
  return { state, work: ping(async () => ({ status: 200, body: all() })) };
}

test("whoever stops reading in the middle of an answer ends the code that makes it", async (t) => {
  const { state, work } = endless();
  const { server, port, reports } = await running(t, { edges: [work] });
  const { body } = await server.fetch(requestFor(port, { path: at, headers: { cookie } }), home);
  const reader = body?.getReader();
  assert.equal(Buffer.from((await reader?.read())?.value ?? []).toString(), "piece");
  await reader?.cancel();
  while (!state.isOver) {
    await nextTurn();
  }
  await server.stop(); // Nothing runs any more, so it does not wait.
  assert.deepEqual(
    reports.filter(({ event }) => event !== "request.answered"),
    [],
  );
});

test("pieces are made only as fast as somebody reads them", async (t) => {
  const { state, work } = endless();
  const { server, port } = await running(t, { edges: [work] });
  await server.fetch(requestFor(port, { path: at, headers: { cookie } }), home);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(state.given < 40, `${state.given} pieces were made for nobody`);
});

test("(S) an answer that fails in the middle breaks off, and the text of the error is not shown", async (t) => {
  const work = ping(async () => ({
    status: 200,
    body: (async function* () {
      yield Buffer.from("one");
      await nextTurn();
      throw new Error("The password is hunter2");
    })(),
  }));
  const { server, port, reports } = await running(t, { edges: [work] });
  const response = await server.fetch(requestFor(port, { path: at, headers: { cookie } }), home);
  await assert.rejects(response.text(), { message: "The answer was broken off." });
  assert.deepEqual(
    reports.map(({ event }) => event),
    ["system.unexpected"],
  );
});

test("a caller that sends its body too slowly gets an answer, and its body is not read any more", async (t) => {
  const { server, port } = await running(t, { edges: [edge], limits: { body: 30 } });
  let isCancelled = false;
  const body = new ReadableStream({
    start: (controller) => controller.enqueue(Buffer.from('{"a"')),
    cancel() {
      isCancelled = true;
    },
  });
  const init = { method: "POST", headers: json, body, duplex: "half" } as RequestInit;
  const request = new Request(`http://localhost:${port}${at}/body`, init);
  const answer = await answerOf(await server.fetch(request, home));
  assert.deepEqual([answer.status, JSON.parse(answer.body).code], [408, "request.too_slow"]);
  assert.equal(isCancelled, true);
});

test("a body that breaks in the middle is an invalid request, whatever its stream throws", async (t) => {
  const { server, port } = await running(t, { edges: [edge] });
  const broken = {
    "one that fails": new ReadableStream({ pull: (controller) => controller.error(new Error("gone")) }),
    "one that gives no bytes": new ReadableStream({ start: (controller) => controller.enqueue({ a: 1 }) }),
  };
  for (const [name, body] of Object.entries(broken)) {
    const init = { method: "POST", headers: json, body, duplex: "half" } as RequestInit;
    const request = new Request(`http://localhost:${port}${at}/body`, init);
    const answer = await answerOf(await server.fetch(request, home));
    assert.deepEqual([answer.status, JSON.parse(answer.body).code], [400, "request.invalid"], name);
  }
});

test("a Request whose body somebody else has read is a mistake of the program, and the log gets its code", async (t) => {
  const { server, port, reports } = await running(t, { edges: [edge] });
  const asked = { method: "POST", path: `${at}/body`, headers: json, body: "{}" };
  const read = requestFor(port, asked);
  await read.text();
  const locked = requestFor(port, asked);
  locked.body?.getReader();
  for (const request of [read, locked]) {
    const answer = await answerOf(await server.fetch(request, home));
    assert.deepEqual([answer.status, JSON.parse(answer.body).code], [500, "system.unexpected"]);
  }
  const codes = reports.map((entry) => "error" in entry && (entry.error as { code?: string }).code);
  assert.deepEqual(codes, ["request.body_used", "request.body_used"]);
});

test("fetch never rejects, also without an address and for what is no Request", async (t) => {
  const { server, port } = await running(t, { edges: [edge] });
  const loose = server.fetch as (request?: unknown, from?: unknown) => Promise<Response>;
  assert.equal((await loose(requestFor(port, { path: at, headers: { cookie } }))).status, 200);
  for (const wrong of [undefined, "http://localhost/", {}]) {
    assert.equal((await loose(wrong, home)).status, 500);
  }
});

test("while the app stops, a request that runs gets its answer, and a new one gets 503", async (t) => {
  const end = Promise.withResolvers<void>();
  const work = ping(async () => {
    await end.promise;
    return { status: 200, body: "done" };
  });
  const { server, port, calls } = await running(t, { edges: [work] });
  const ask = async () => answerOf(await server.fetch(requestFor(port, { path: at, headers: { cookie } }), home));
  const runs = ask();
  while (!calls.includes("find")) {
    await nextTurn();
  }
  const stopped = server.stop("failed");
  const asked = calls.length;
  const refused = await ask();
  assert.deepEqual([refused.status, JSON.parse(refused.body).code], [503, "system.busy"]);
  end.resolve();
  assert.equal((await runs).body, "done");
  await stopped;
  assert.equal((await ask()).status, 503);
  assert.equal(calls.length, asked, "Somebody was looked up for a request that came too late.");
});

test("a stop that does not wait gives a request that runs its answer, and breaks off one that was begun", async (t) => {
  const { seen, work } = waiting();
  const first = await running(t, { edges: [work] });
  const answer = first.server.fetch(requestFor(first.port, { path: at, headers: { cookie } }), home);
  while (seen.length === 0) {
    await nextTurn();
  }
  await first.server.stop("now");
  assert.equal((await answer).status, 503);

  const second = await running(t, { edges: [endless().work] });
  const begun = await second.server.fetch(requestFor(second.port, { path: at, headers: { cookie } }), home);
  await second.server.stop("now");
  await assert.rejects(begun.text(), { message: "The answer was broken off." });
});
