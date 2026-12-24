// The cookie of a sign-in in both modes (RFC 45 rule 25, RFC 47 rules 10 and 11).
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { signInCookie } from "../../src/accounts/cookie.ts";
import { failure, running } from "../support/app.ts";
import { codeOf, secret, signingIn } from "./support/signing-in.ts";

test("(S) RFC 47 rule 10: the cookie of each mode, as a whole", () => {
  const development = signInCookie("development", 3000);
  assert.equal(development.with("s3"), "sign-in-3000=s3; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax");
  assert.equal(development.gone, "sign-in-3000=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax");
  const production = signInCookie("production", 3000);
  assert.equal(production.with("s3"), "__Host-sign-in=s3; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax; Secure");
  assert.equal(production.gone, "__Host-sign-in=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure");
});

test("(S) RFC 47 rule 10: in development, the cookie of production signs nobody in", async (t) => {
  const { send, cookie, calls } = await signingIn(t);
  assert.equal(
    codeOf(await send("/api/ping", { method: "GET", cookies: [`__Host-sign-in=${secret}`] })),
    "auth.required",
  );
  assert.deepEqual(calls, []);
  await send("/api/ping", { method: "GET", cookies: [`${cookie}=${secret}`] });
  assert.deepEqual(calls, [["whoAsks", secret]]);
});

/** Whoever has the cookie of production is Ada. */
const inProduction = (t: TestContext) =>
  running(
    t,
    {
      signInCookies: [signInCookie("production", 3000).name],
      whoAsks: async ({ cookies }) =>
        cookies["__Host-sign-in"] === secret
          ? { kind: "user", user: "ada" }
          : { kind: "nobody", code: "auth.required" },
    },
    { workspaces: "one" },
  );

test("(S) RFC 47 rule 10: in production, the cookie of development signs nobody in", async (t) => {
  const { ask, port } = await inProduction(t);
  assert.equal((await ask("GET /api/ping", [`Cookie: __Host-sign-in=${secret}`])).status, 200);
  assert.equal(codeOf(await ask("GET /api/ping", [`Cookie: sign-in-${port}=${secret}`])), "auth.required");
});

test("(S) RFC 47 rule 11: in production, a page that was opened without https is another website", async (t) => {
  const { ask } = await inProduction(t);
  const from = (origin: string) => ask("POST /api/ping", [`Cookie: __Host-sign-in=${secret}`, `Origin: ${origin}`]);
  assert.equal((await from("https://app.example")).status, 200);
  const { status, body } = failure(await from("http://app.example"));
  assert.deepEqual([status, body.code], [403, "auth.cross_site"]);
});
