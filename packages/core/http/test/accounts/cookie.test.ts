// The cookie of a sign-in in both modes (RFC 45 rule 25, RFC 47 rules 10 and 11), and that of a known browser (RFC 52).
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { knownCookie, signInCookie } from "../../src/accounts/cookie.ts";
import { failure, running } from "../support/app.ts";
import { codeOf, home, known, secret, signingIn } from "./support/signing-in.ts";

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
  assert.deepEqual(calls, [["whoAsks", secret, [undefined, undefined, undefined]]]);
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

test("(S) RFC 52 rule 10: the cookie of a known browser in each mode, as a whole", () => {
  assert.equal(
    knownCookie("development", 3000).with("k5"),
    "known-3000=k5; Path=/; Max-Age=7776000; HttpOnly; SameSite=Lax",
  );
  assert.equal(
    knownCookie("production", 3000).with("k5"),
    "__Host-known=k5; Path=/; Max-Age=7776000; HttpOnly; SameSite=Lax; Secure",
  );
});

test("(S) RFC 52 rule 11: a known browser is named, and one with two such cookies is not", async (t) => {
  const { post, calls, port } = await signingIn(t);
  const headers = ["Sec-Fetch-Site: same-origin"];
  const fromOf = async (address: "sign-in" | "finish", ...values: readonly string[]) => {
    await post(address, { headers, cookies: values.map((value) => `known-${port}=${value}`) });
    return calls.at(-1)?.[3];
  };
  for (const address of ["sign-in", "finish"] as const) {
    assert.deepEqual(await fromOf(address, known), { ...home, known });
    assert.deepEqual(await fromOf(address, known, known), home);
    assert.deepEqual(await fromOf(address), home);
  }
  // The one of production does not count in development.
  await post("sign-in", { headers, cookies: [`__Host-known=${known}`] });
  assert.deepEqual(calls.at(-1)?.[3], home);
});

test("(S) RFC 52 rules 10 and 11: the cookie of a known browser signs nobody in, and signing out leaves it", async (t) => {
  const { send, post, port, cookie, calls } = await signingIn(t);
  const cookies = [`known-${port}=${known}`];
  assert.equal(codeOf(await send("/api/ping", { method: "GET", cookies })), "auth.required");
  assert.deepEqual(calls, []);
  const { headers } = await post("sign-out", { cookies, headers: ["Sec-Fetch-Site: same-origin"] });
  assert.equal(headers["set-cookie"], `${cookie}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`);
});

test("(S) RFC 52 rule 4: the sender is what a named proxy says, and otherwise the other end", async (t) => {
  const headers = ["X-Forwarded-For: 203.0.113.1, 198.51.100.7"];
  for (const [proxies, sender] of [
    [["127.0.0.1"], "198.51.100.7"],
    [[], "127.0.0.1"],
  ] as const) {
    const { post, calls } = await signingIn(t, {}, { proxies });
    await post("sign-in", { headers });
    assert.deepEqual(calls.at(-1)?.[3], { sender });
  }
});
