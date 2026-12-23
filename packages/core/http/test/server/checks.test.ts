// The order of the first checks, through a real server (RFC 36 rules 3, 5, 6, 12, 21 and 22; RFC 31 rule 15).
import assert from "node:assert/strict";
import { Server } from "node:net";
import { test } from "node:test";
import { failure, type Heard, open, ping, running, unavailable } from "../support/app.ts";

const forAll = { "x-content-type-options": "nosniff", "cache-control": "no-store" };
const text = { ...forAll, "content-type": "text/plain; charset=utf-8" };
const ready: Heard = { status: 200, headers: text, body: "ready" };
const notReady: Heard = { status: 503, headers: text, body: "not ready" };

const cookie = (value: string) => `Cookie: s=${value}`;
const ownPage = "Sec-Fetch-Site: same-origin";
const foreignPage = "Sec-Fetch-Site: cross-site";
const codeOf = (heard: Heard) => failure(heard).body.code;

test("RFC 36 rule 12: of all checks that do not pass, the earliest answers", async (t) => {
  const { ask, calls, asked } = await running(t);
  const twoHosts = "Host: b";
  const steps: [line: string, headers: string[], code: string, called: string[]][] = [
    ["POST /w/none/nothing", [twoHosts, cookie("x"), foreignPage], "request.invalid", []],
    ["POST /w/none/nothing", [cookie("x"), foreignPage], "request.unknown_address", []],
    ["POST /w/none/api/ping", [cookie("x"), foreignPage], "auth.cross_site", []],
    ["POST /w/none/api/ping", [cookie("x"), ownPage], "auth.sign_in_needed", ["whoAsks"]],
    ["POST /w/none/api/ping", [cookie("ada"), ownPage], "workspace.not_found", ["whoAsks", "find"]],
    ["POST /w/down/api/ping", [cookie("ada"), ownPage], "workspace.unavailable", ["whoAsks", "find"]],
  ];
  for (const [line, headers, code, called] of steps) {
    calls.length = 0;
    assert.equal(codeOf(await ask(line, headers)), code);
    assert.deepEqual(calls, called, code);
  }
  assert.deepEqual(await ask("GET /.ready", [twoHosts, cookie("x"), foreignPage]), ready);

  calls.length = 0;
  const { status, body } = await ask("POST /w/acme/api/ping/a%20b", [cookie("ada"), ownPage]);
  assert.deepEqual([status, JSON.parse(body), calls], [200, ["a b"], ["whoAsks", "find"]]);
  assert.deepEqual(asked, [{ edge: "ping", workspaceId: "ws-acme", asker: "member of ada" }]);
});

test("RFC 36 rules 3 and 5: until the app runs, and after its stop, it says only that it is not ready", async (t) => {
  const { ask, server, calls } = await open(t);
  assert.deepEqual(await ask("GET /.ready"), notReady);
  assert.deepEqual(await ask("HEAD /.ready"), { ...notReady, body: "" });
  assert.equal(codeOf(await ask("GET /w/acme/api/ping", [cookie("ada")])), "system.busy");
  assert.deepEqual(calls, []);
  server.running();
  assert.deepEqual(await ask("GET /.ready"), ready);
  assert.deepEqual(await ask("GET /.ready?why"), ready);
  assert.deepEqual(await ask("HEAD /.ready"), { ...ready, body: "" });
});

test("RFC 36 rule 6: every other address that begins with a dot is unknown", async (t) => {
  const { ask } = await running(t);
  for (const line of ["GET /.other", "GET /.ready/a", "GET /.READY", "POST /.ready", "GET /w/acme/.ready", "GET /"]) {
    assert.equal(codeOf(await ask(line, [cookie("ada"), ownPage])), "request.unknown_address", line);
  }
  // Whole parts are compared.
  for (const line of ["GET /w/acme/api/pinger", "GET /w/acme/api", "GET /w/acme/API/ping"]) {
    assert.equal(codeOf(await ask(line, [cookie("ada")])), "request.unknown_address", line);
  }
});

test("RFC 36: nobody learns whether a workspace exists, and no body is waited for", async (t) => {
  const { ask, calls } = await running(t);
  const withBody = ["Content-Length: 5"]; // It never comes.
  const [there, notThere] = [
    await ask("POST /w/acme/api/ping", withBody),
    await ask("POST /w/none/api/ping", withBody),
  ];
  assert.deepEqual(failure(there), {
    status: 401,
    headers: { ...forAll, "content-type": "application/problem+json", "www-authenticate": "Bearer" },
    body: { title: "Sign in, or send a token.", status: 401, code: "auth.required", retry: false },
  });
  assert.deepEqual(failure(notThere), failure(there));
  assert.deepEqual(calls, []);
});

test("RFC 36 rule 16: whoever is not in a workspace hears the same as if it did not exist", async (t) => {
  const { ask } = await running(t);
  const [foreign, none] = [
    await ask("GET /w/other/api/ping", [cookie("ada")]),
    await ask("GET /w/none/api/ping", [cookie("ada")]),
  ];
  assert.deepEqual(failure(foreign), {
    status: 404,
    headers: { ...forAll, "content-type": "application/problem+json" },
    body: {
      ...{ title: "There is no such workspace, or you do not belong to it.", status: 404 },
      ...{ code: "workspace.not_found", retry: false },
    },
  });
  assert.deepEqual(failure(none), failure(foreign));
});

test("RFC 36 rules 20 and 22: a sign-in that is there twice, or beside a token, is looked up for nobody", async (t) => {
  const { ask, calls } = await running(t);
  for (const headers of [
    ["Cookie: s=ada; s=ada"],
    ["Cookie: s=ada", "Cookie: s=x"],
    [cookie("ada"), "Authorization: Bearer ada"],
  ]) {
    assert.equal(codeOf(await ask("GET /w/acme/api/ping", headers)), "auth.required");
  }
  assert.deepEqual(calls, []);
  assert.equal((await ask("GET /w/acme/api/ping", ["Cookie: a=1; a=2; s=ada"])).status, 200);
  assert.equal((await ask("POST /w/acme/api/ping", ["Authorization: Bearer ada"])).status, 200);
});

test("RFC 36 rule 22: only the cookies that hold a sign-in are given to whoever looks it up", async (t) => {
  const given: unknown[] = [];
  const whoAsks = async (credentials: object) => {
    given.push(credentials);
    return { kind: "user", user: "ada" } as const;
  };
  const { ask } = await running(t, { whoAsks });
  await ask("GET /w/acme/api/ping", ["Cookie: a=1; s=ada; S=2; b=3"]);
  await ask("GET /w/acme/api/ping", ["Cookie: a=1", "Authorization: Bearer t"]);
  assert.deepEqual(given, [{ cookies: { s: "ada" } }, { cookies: {}, bearer: "t" }]);
});

test("RFC 36 rule 21: a browser that asks first is answered before every later check", async (t) => {
  const { ask, calls } = await running(t);
  const question = ["Access-Control-Request-Method: POST"];
  assert.deepEqual(await ask("OPTIONS /nothing", [...question, "Origin: https://page.example"]), {
    status: 204,
    headers: {
      ...forAll,
      ...{ "access-control-allow-origin": "https://page.example", "access-control-allow-credentials": "true" },
      ...{ "access-control-allow-methods": "POST", "access-control-max-age": "600", vary: "Origin" },
    },
    body: "",
  });
  assert.deepEqual(await ask("OPTIONS /nothing", [...question, "Origin: https://bad.example"]), {
    ...{ status: 204, headers: forAll, body: "" },
  });
  assert.deepEqual(calls, []);
  // Without this header, the page could not read why it was refused.
  const { headers } = await ask("GET /w/acme/api/ping", ["Origin: https://page.example"]);
  assert.equal(headers["access-control-allow-origin"], "https://page.example");
});

test("RFC 36 rule 36: no answer names what the server is made of", async (t) => {
  const { ask } = await running(t);
  for (const line of ["GET /.ready", "GET /nothing", "GET /w/acme/api/ping", "GET /w/none/api/ping", "GET //"]) {
    const { headers } = await ask(line, [cookie("ada")]);
    assert.deepEqual([headers.server, headers["x-powered-by"]], [undefined, undefined], line);
  }
});

test("a check that throws gives system.unexpected, and only the report has the error", async (t) => {
  const { ask, reports } = await running(t, { whoAsks: () => Promise.reject(unavailable) });
  const heard = await ask("GET /w/acme/api/ping", [cookie("ada")]);
  assert.equal(codeOf(heard), "system.unexpected");
  assert.doesNotMatch(heard.body, /ada@/);
  assert.deepEqual(reports, [
    { event: "system.unexpected", request: JSON.parse(heard.body).request, error: unavailable },
  ]);
});

test("an error of the server after it listens does not end the app", async (t) => {
  const { mock } = t.mock.method(Server.prototype, "listen");
  const { ask, reports } = await running(t);
  const server = mock.calls.at(-1)?.this;
  assert.ok(server instanceof Server);
  const error = Object.assign(new Error("accept"), { code: "EMFILE" });
  server.emit("error", error);
  assert.deepEqual(reports, [{ event: "system.unexpected", error }]);
  assert.deepEqual(await ask("GET /.ready"), ready);
});

test("after its stop, nothing stays open, also if it is asked twice", { timeout: 5_000 }, async (t) => {
  const never = new Promise<never>(() => {});
  const { ask, server, port } = await running(t, { edges: [ping(() => never)] });
  const unanswered = ask("GET /w/acme/api/ping", [cookie("ada")]);
  assert.deepEqual(await ask("GET /.ready"), ready);
  await Promise.all([server.stop(), server.stop()]);
  assert.equal((await unanswered).body, "");
  await server.stop();
  await assert.rejects(fetch(`http://127.0.0.1:${port}/.ready`));
});

test("RFC 31 rules 13 to 17: in development, a stranger hears only whether the server is ready", async (t) => {
  const { ask, port, server, asked } = await open(t, { inDevelopment: true });
  const link = /\/\.try\/[\w-]+$/m.exec(server.window ?? "")?.[0] ?? assert.fail();
  assert.deepEqual(await ask("GET /w/acme/api/ping", [cookie("ada")]), notReady);
  server.running();
  const opened = await ask(`GET ${link}`);
  assert.deepEqual([opened.status, opened.headers.location], [303, "/"]);
  const known = opened.headers["set-cookie"]?.split(";")[0] ?? assert.fail();

  const signedIn = [cookie("ada"), ownPage];
  const strangers: [line: string, headers: string[], host?: string][] = [
    ["GET /w/acme/api/ping", []],
    ["GET /nothing", []],
    ["GET /.other", ["Cookie: try-1=x"]],
    // What the app does not know is worth nothing, wherever it goes.
    ["GET /w/acme/api/ping", [cookie("x")]],
    ["GET /nothing", ["Authorization: Bearer x"]],
    ["POST /w/acme/api/ping", [cookie("x"), foreignPage]],
    ["GET /w/acme/api/ping", ["Cookie: s=ada; s=ada"]],
    ["GET /w/acme/api/ping", [cookie("ada"), "Authorization: Bearer ada"]],
    // Under another name, or from a foreign page, nothing helps.
    ["GET /w/acme/api/ping", [`Cookie: s=ada; ${known}`, ownPage], `bad.example:${port}`],
    ["GET /w/acme/api/ping", [`Cookie: s=ada; ${known}`, "Origin: https://bad.example"]],
    ["OPTIONS /", ["Access-Control-Request-Method: POST", "Origin: https://page.example"], "bad.example"],
  ];
  for (const [line, headers, host] of strangers) {
    assert.deepEqual(await ask(line, headers, host), ready, `${line} ${headers}`);
  }
  assert.deepEqual(asked, []);
  // Only its browser may ask first, and hears what it hears in production (RFC 36 rule 21).
  for (const origin of ["https://bad.example", "null"]) {
    const question = ["Access-Control-Request-Method: POST", `Origin: ${origin}`];
    assert.deepEqual(await ask("OPTIONS /", question), { status: 204, headers: forAll, body: "" });
  }
  // With a sign-in that the app knows, the cookie of the link is not needed.
  assert.equal((await ask("POST /w/acme/api/ping", signedIn)).status, 200);
  assert.equal(codeOf(await ask("GET /nothing", signedIn)), "request.unknown_address");
  assert.equal(codeOf(await ask("POST /w/acme/api/ping", [cookie("ada"), foreignPage])), "auth.cross_site");
  // With the cookie of the link, it goes on like anybody.
  assert.equal(codeOf(await ask("GET /w/acme/api/ping", [`Cookie: ${known}`])), "auth.required");
});

test("in production there is no link", async (t) => {
  const { server, ask } = await running(t);
  assert.equal(server.window, undefined);
  assert.equal(codeOf(await ask("GET /.try/x")), "request.unknown_address");
});
