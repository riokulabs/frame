// What somebody sees who opened the link of an app in development (RFC 31 rule 14).
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { signingIn } from "../accounts/support/signing-in.ts";
import { failure, ping, running } from "../support/app.ts";

const runs = "This app runs.";
const many = " It has many workspaces: write /w/ and the name of one in front of an address, such as /w/acme/projects.";
const withSignUp = `${runs} To sign up, begin with POST /.auth/sign-up and {"address":"you@example.com"}.${many}`;
const plain = { "x-content-type-options": "nosniff", "cache-control": "no-store" };
const page = (body: string) => ({
  ...{ status: 200, headers: { ...plain, "content-type": "text/plain; charset=utf-8" }, body },
});
const unknown = (status = 404) => ({
  ...{ status, headers: { ...plain, "content-type": "application/problem+json" } },
  body: { title: "There is nothing at this address.", status, code: "request.unknown_address", retry: false },
});

/** An app without signing in, whose link was opened. */
async function opened(t: TestContext, ...given: [options?: object, core?: object]) {
  const [options, core] = given;
  const app = await running(t, { inDevelopment: true, ...options }, core);
  const link = /\/\.try\/[\w-]+$/m.exec(app.server.window ?? "")?.[0] ?? assert.fail();
  const { headers } = await app.ask(`GET ${link}`);
  assert.equal(headers["location"], "/");
  return { ...app, cookie: `Cookie: ${headers["set-cookie"]?.split(";")[0] ?? assert.fail()}` };
}

test("RFC 31 rule 14: whoever opened the link reads at / that the app runs, and how to sign up", async (t) => {
  const { send } = await signingIn(t);
  assert.deepEqual(await send("/", { method: "GET" }), page(withSignUp));
});

test("RFC 31 rule 14: without signing up, the text does not speak of it", async (t) => {
  for (const signUp of [false, undefined]) {
    const { send } = await signingIn(t, {}, { signUp });
    assert.deepEqual(await send("/", { method: "GET" }), page(runs + many), String(signUp));
  }
  // It is on, but nothing here can sign anybody up, so that address is not there.
  const { ask, cookie } = await opened(t, {}, { signUp: true });
  assert.deepEqual(await ask("GET /", [cookie]), page(runs + many));
  const one = await opened(t, {}, { workspaces: "one" });
  assert.deepEqual(await one.ask("GET /", [one.cookie]), page(runs));
});

test("RFC 31 rule 14: another method and every other address are as before", async (t) => {
  const { ask, cookie } = await opened(t);
  for (const line of ["POST /", "DELETE /", "GET /index.html", "GET /w/acme", "GET /.auth/sign-up"]) {
    assert.deepEqual(failure(await ask(line, [cookie])), unknown(), line);
  }
});

test("RFC 31 rule 14: an edge that has this address comes first, and has no other", async (t) => {
  const edge = { ...ping(async () => ({ status: 200, body: "mine" })), answers: ["/"] };
  const { ask, cookie } = await opened(t, { edges: [edge] }, { workspaces: "one" });
  const sent = [cookie, "Authorization: Bearer ada"];
  assert.equal((await ask("GET /", sent)).body, "mine");
  assert.deepEqual(failure(await ask("GET /other", sent)), unknown());
});

test("(S) RFC 31 rules 15 to 17: a stranger hears at / only whether the app is ready", async (t) => {
  const { ask, cookie } = await opened(t);
  const ready = page("ready");
  assert.deepEqual(await ask("GET /"), ready);
  assert.deepEqual(await ask("GET /", ["Cookie: try-1=x"]), ready);
  assert.deepEqual(await ask("GET /", [cookie, "Origin: https://evil.example"]), ready);
  assert.deepEqual(await ask("GET /", [cookie], "evil.example"), ready);
  // A sign-in opens the app, but it is not the link.
  assert.deepEqual(failure(await ask("GET /", ["Authorization: Bearer ada"])), unknown());
});

test("(S) RFC 31 rule 14: in production there is no such page", async (t) => {
  const { ask } = await running(t);
  assert.deepEqual(failure(await ask("GET /", ["Authorization: Bearer ada"])), unknown());
});
