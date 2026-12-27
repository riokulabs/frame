// What an edge gets and may answer, through a real server (RFC 36 rules 10, 26 to 30 and 32).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { EdgeAnswer, EdgeContext } from "@unpublished/contracts";
import type { Edge } from "../../src/server/server.ts";
import { context, failure, ping, running } from "../support/app.ts";
import { send } from "../support/connection.ts";

const ada = "Cookie: s=ada";
const line = "GET /w/acme/api/ping";
const forAll = { "x-content-type-options": "nosniff", "cache-control": "no-store" };
const unexpected = {
  status: 500,
  headers: { ...forAll, "content-type": "application/problem+json" },
  body: { title: "Something went wrong in the app.", status: 500, code: "system.unexpected", retry: false },
};
const always = (answer: unknown) => ping(async () => answer as EdgeAnswer);
async function* pieces(...texts: string[]) {
  for (const text of texts) {
    yield Buffer.from(text);
  }
}

test("RFC 36 rules 26 and 27: an edge gets its request, and learns neither who asks nor where", async (t) => {
  const names: string[] = [];
  const edge = ping(async (ctx, { method, path, query, headers }) => {
    names.push(...Object.keys(ctx).sort());
    const link = ctx.linkTo(["ö"], "a=1");
    const answer = await ctx.run("ticket.create", {});
    return { status: 201, body: JSON.stringify({ method, path, query, headers, link, answer }) };
  });
  const { ask, port } = await running(t, { edges: [edge] });
  const { status, body } = await ask("PUT /w/acme/api/ping/a%2Bb?x=1&x=2", [
    ada,
    "Sec-Fetch-Site: none",
    "If-Match: 7",
  ]);
  assert.equal(status, 201);
  assert.deepEqual(JSON.parse(body), {
    ...{ method: "PUT", path: ["a+b"], link: "/w/acme/api/ping/%C3%B6?a=1" },
    query: [
      ["x", "1"],
      ["x", "2"],
    ],
    headers: { host: `localhost:${port}`, connection: "close", "sec-fetch-site": "none", "if-match": "7" },
    answer: { ok: true, hidden: false, repeated: false, output: { action: "ticket.create", asker: "member of ada" } },
  });
  // The test gives them to the server beside the rest.
  assert.deepEqual(names, [
    "actions",
    "described",
    "failed",
    "failureOf",
    "find",
    "get",
    "history",
    "linkTo",
    "run",
    "settings",
    "use",
  ]);
});

test("RFC 36 rule 27: an edge never gets the cookie, the token or the header with the workspace", async (t) => {
  const edge = ping(async (_, { headers }) => ({ status: 200, body: JSON.stringify(headers) }));
  const { ask } = await running(t, { edges: [edge] }, { workspaceHeader: true });
  for (const signIn of [
    "cookie: s=ada",
    "COOKIE: a=1; s=ada",
    "Authorization: Bearer ada",
    "AUTHORIZATION: bearer ada",
  ]) {
    const { status, body } = await ask("GET /api/ping", [signIn, "X-Workspace: acme", "X-Other: 1"]);
    assert.equal(status, 200, signIn);
    const { host: _, ...headers } = JSON.parse(body);
    assert.deepEqual(headers, { connection: "close", "x-other": "1" }, signIn);
  }
});

const noAnswers: Readonly<Record<string, unknown>> = {
  nothing: undefined,
  "an empty object": {},
  "status 99": { status: 99 },
  "status 101": { status: 101 },
  "status 600": { status: 600 },
  "half a status": { status: 200.5 },
  "a status as a text": { status: "200" },
  "a number as its body": { status: 200, body: 5 },
  "a list as its body": { status: 200, body: ["a"] },
  "a line break in a header": { status: 200, headers: { a: "b\r\nc: d" } },
  "a line break in the second value": { status: 200, headers: { a: ["b", "b\nc: d"] } },
  "a space in the name of a header": { status: 200, headers: { "a b": "c" } },
  "a number in a header": { status: 200, headers: { a: [5] } },
  ...Object.fromEntries(
    [
      ...["Content-Length", "transfer-encoding", "CONNECTION", "Keep-Alive", "Trailer", "Upgrade"],
      ...["Access-Control-Allow-Origin", "access-control-x"],
    ].map((name) => [`the header ${name}`, { status: 200, headers: { [name]: "1" } }]),
  ),
  ...Object.fromEntries(
    ["s=1", " s =1; Path=/", "=s=1", "s"].map((value) => [
      `the cookie "${value}"`,
      { status: 200, headers: { "Set-Cookie": ["a=1", value] } },
    ]),
  ),
};
test("RFC 36 rules 29 and 30: an answer that cannot be used fails alone", async (t) => {
  for (const [name, answer] of Object.entries(noAnswers)) {
    const edge = ping(async (_, { path }) =>
      path.length === 0 ? (answer as EdgeAnswer) : { status: 200, body: "fine" },
    );
    const { ask, reports } = await running(t, { edges: [edge] });
    const [bad, good] = await Promise.all([ask(line, [ada]), ask(`${line}/a`, [ada])]);
    assert.deepEqual(failure(bad), unexpected, name);
    assert.equal(good.body, "fine", name);
    const { request } = JSON.parse(bad.body);
    const faults = reports.filter(({ event }) => event === "system.unexpected");
    assert.deepEqual(
      faults.map((entry) => ({ ...entry, error: 0 })),
      [{ event: "system.unexpected", request, edge: "ping", error: 0 }],
    );
  }
});

test("RFC 36 rule 30: an edge that throws fails alone, and only the report has the error", async (t) => {
  const error = new Error("ada@example.com");
  const { ask, reports } = await running(t, { edges: [ping(() => Promise.reject(error))] });
  const heard = await ask(line, [ada]);
  assert.deepEqual(failure(heard), unexpected);
  const { request } = JSON.parse(heard.body);
  assert.deepEqual(reports, [
    { event: "system.unexpected", request, edge: "ping", error },
    { event: "request.answered", request, edge: "ping", route: "other", status: 500 },
  ]);
});

test("RFC 36 rule 29: pieces arrive whole, and one that fails shows that something is missing", async (t) => {
  const error = new Error("late");
  const bodies: Readonly<Record<string, () => AsyncIterable<Uint8Array>>> = {
    whole: () => pieces("é", "", "b"),
    none: () => pieces(),
    early: () => ({ [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(error) }) }),
    async *late() {
      yield Buffer.from("first");
      await new Promise(setImmediate);
      throw error;
    },
  };
  const edge = ping(async (_, { path }) => ({ status: 200, body: bodies[path[0] ?? ""]?.() ?? assert.fail() }));
  const { ask, port, reports } = await running(t, { edges: [edge] });
  // Each piece has its length ahead, and 0 is the end.
  assert.equal((await ask(`${line}/whole`, [ada])).body, "2\r\né\r\n1\r\nb\r\n0\r\n\r\n");
  assert.equal((await ask(`${line}/none`, [ada])).body, "0\r\n\r\n");
  assert.deepEqual(failure(await ask(`${line}/early`, [ada])), unexpected);
  const cut = await send(port, `${line}/late HTTP/1.1\r\nHost: a\r\n${ada}\r\n\r\n`);
  assert.match(cut, /^HTTP\/1\.1 200 OK\r\n/);
  assert.doesNotMatch(cut, /0\r\n\r\n$/);
  assert.equal(reports.filter((entry) => entry.event === "system.unexpected" && entry.error === error).length, 2);
});

test("RFC 36 rule 29: no answer runs into the next one on the same connection", async (t) => {
  const unread = { [Symbol.asyncIterator]: () => assert.fail("Nobody gets these pieces.") };
  const answers: Readonly<Record<string, EdgeAnswer>> = {
    text: { status: 200, body: "é".repeat(1_000) },
    bytes: { status: 200, body: Buffer.from("é") },
    empty: { status: 204, body: "left out" },
    same: { status: 304, body: "left out" },
    pieces: { status: 204, body: unread },
    last: { status: 200, body: "last" },
  };
  const edge = ping(async (_, { path, method }) => {
    const answer = answers[path[0] ?? ""] ?? assert.fail();
    return method === "HEAD" ? { ...answer, status: 200 } : answer;
  });
  const { port } = await running(t, { edges: [edge] });
  // The length is that of the bytes, because a program reads just as many.
  const cases = [
    ["GET", "text", "2000", "é".repeat(1_000)],
    ["GET", "bytes", "2", "é"],
    ["HEAD", "text", "2000", ""],
    ["HEAD", "pieces", undefined, ""],
    ["GET", "empty", undefined, ""],
    ["GET", "same", undefined, ""],
    ["GET", "pieces", undefined, ""],
  ] as const;
  for (const [method, name, length, body] of cases) {
    const rest = `HTTP/1.1\r\nHost: a\r\n${ada}\r\n`;
    const both = await send(
      port,
      `${method} /w/acme/api/ping/${name} ${rest}\r\nGET /w/acme/api/ping/last ${rest}Connection: close\r\n\r\n`,
    );
    const [first = "", ...second] = both.split(/(?=HTTP\/1\.1 \d)/);
    assert.equal(first.slice(first.indexOf("\r\n\r\n") + 4), body, `${method} ${name}`);
    assert.equal(/content-length: (\d+)/.exec(first)?.[1], length, `${method} ${name}`);
    assert.match(second.join(""), /^HTTP\/1\.1 200 OK\r\n[\s\S]*\r\n\r\nlast$/, `${method} ${name}`);
  }
});

test("RFC 36 rules 21, 29 and 36: what an edge says is joined with what http says", async (t) => {
  const headers = {
    Vary: "Accept",
    "Cache-Control": "private",
    "X-Content-Type-Options": "off",
    "Set-Cookie": ["a=1", "S=2"],
  };
  const { ask, port } = await running(t, { edges: [always({ status: 200, headers })] });
  assert.deepEqual((await ask(line, [ada, "Origin: https://page.example"])).headers, {
    ...{ vary: "Accept, Origin", "cache-control": "private", "x-content-type-options": "nosniff" },
    "set-cookie": "a=1\nS=2",
    ...{ "access-control-allow-origin": "https://page.example", "access-control-allow-credentials": "true" },
  });
  const raw = await send(port, `${line} HTTP/1.1\r\nHost: a\r\n${ada}\r\nConnection: close\r\n\r\n`);
  assert.deepEqual(raw.match(/set-cookie: .*/g), ["set-cookie: a=1", "set-cookie: S=2"]);
});

test("RFC 36 rule 32: a route that was not given at the start is other", async (t) => {
  const edge = ping(async (_, { path }) => ({ status: 200, route: path.join("/") }), ["/tickets/{id}"]);
  const { ask, reports } = await running(t, { edges: [edge] });
  await ask(`${line}/%2Ftickets`, [ada]); // No such address.
  await ask(`${line}/tickets/7`, [ada]);
  const known: Edge = { ...edge, answer: async () => ({ status: 200, route: "/tickets/{id}" }) };
  const second = await running(t, { edges: [known] });
  await second.ask(line, [ada]);
  const routes = [...reports, ...second.reports].map((entry) => entry.event === "request.answered" && entry.route);
  assert.deepEqual(routes, ["other", "/tickets/{id}"]);
});

test("RFC 36 rule 33: only a request whose actions all had a key can be tried again", async (t) => {
  const edge = ping(async (ctx, { path }) => {
    for (const key of path) {
      await ctx.run("a", {}, key === "none" ? undefined : key);
    }
    return ctx.failed({ code: "system.outcome_unknown" });
  });
  const { ask } = await running(t, { edges: [edge] });
  for (const [path, retry] of [
    ["/k1/k2", true],
    ["/none/k1", false],
    ["/k1/none", false],
  ] as const) {
    assert.equal(failure(await ask(`${line}${path}`, [ada])).body.retry, retry, path);
  }
});

test("after its answer, a context runs nothing, and the signal stays as it is", async (t) => {
  const contexts: EdgeContext[] = [];
  const signals: AbortSignal[] = [];
  const edge = ping(async (ctx, { signal }) => {
    contexts.push(ctx);
    signals.push(signal as AbortSignal);
    return { status: 200 };
  });
  const ran: string[] = [];
  const { ask } = await running(t, {
    edges: [edge],
    contextOf: () => ({
      ...context,
      async run(action) {
        ran.push(action);
        return assert.fail();
      },
      async find() {
        ran.push("find");
        return assert.fail();
      },
    }),
  });
  await ask(line, [ada]);
  await assert.rejects(async () => contexts[0]?.run("ticket.create", {}), /has its answer already/);
  await assert.rejects(async () => contexts[0]?.find({ from: "ticket" }), /has its answer already/);
  assert.deepEqual(ran, []);
  await ask("GET /.ready");
  assert.equal(signals[0]?.aborted, false);
});

test("two people of two workspaces who ask at the same moment each get only their own", async (t) => {
  const edge = ping(async (ctx, { path }) => {
    await new Promise(setImmediate);
    const answer = await ctx.run(path[0] ?? "", {});
    return { status: 200, body: JSON.stringify(answer.ok && answer.output) };
  });
  const { ask } = await running(t, {
    edges: [edge],
    whoAsks: async ({ cookies }) => ({ kind: "user", user: cookies.s ?? assert.fail() }),
    memberOf: async (user, id) => (id === { ada: "ws-acme", bob: "ws-other" }[user] ? `${user} in ${id}` : undefined),
  });
  await Promise.all(
    Array.from({ length: 200 }, async (_, index) => {
      const [user, name, id] = index % 2 === 0 ? ["ada", "acme", "ws-acme"] : ["bob", "other", "ws-other"];
      const { body } = await ask(`GET /w/${name}/api/ping/a${index}`, [`Cookie: s=${user}`]);
      assert.deepEqual(JSON.parse(body), { action: `a${index}`, asker: `${user} in ${id}` });
    }),
  );
});

test("RFC 23 rule 55: over HTTP, a failure of an action and one of the server say what to do", async (t) => {
  const refusal = { ok: false, code: "input.invalid", message: "No.", fields: ["title"] } as const;
  const { ask } = await running(t, { edges: [ping(async (ctx) => ctx.failed(refusal))] });
  const fixes = [
    await ask("GET /w/acme/api/ping", ["Cookie: s=ada"]),
    await ask("GET /w/acme/nowhere", ["Cookie: s=ada"]),
  ].map(({ body }) => JSON.parse(body).fix);
  assert.deepEqual(fixes, [
    "Correct what `faults` or the message names, and send it again.",
    "Look up the address in the description of the app.",
  ]);
});
